// Central de Recursos PodPrô: cadastro de lead (Wix CMS) + análise de questão por foto (Gemini)
// Leads gravados na coleção LeadsRecursos do site Wix (institutoaya.com)
const WIX_SITE = process.env.WIX_SITE_ID || '7c56e863-c389-46ab-9ec7-d0322c4588ea';
const COL = 'LeadsRecursos';
async function wix(path, body) {
  const r = await fetch('https://www.wixapis.com/wix-data/v2/items/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: process.env.WIX_API_KEY, 'wix-site-id': WIX_SITE },
    body: JSON.stringify(Object.assign({ dataCollectionId: COL }, body))
  });
  if (!r.ok) throw new Error('wix ' + r.status + ' ' + (await r.text()).slice(0, 200));
  return r.json();
}
async function buscar(filtro) {
  const j = await wix('query', { query: { filter: filtro, paging: { limit: 1 } } });
  return (j.dataItems || [])[0] || null;
}
async function salvar(id, data) {
  const item = { data };
  if (id) { item.id = id; data._id = id; }
  const j = await wix('save', { dataItem: item });
  return j.dataItem;
}
const MODELO = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const LIMITE_DIA = 3;

const REGRAS = `Regras gerais de recurso em concursos públicos no Brasil (valem para quase todas as bancas):
- um recurso por questão, individual;
- fundamentação lógica e consistente, citando a fonte (obra, autor, ano, página ou artigo de lei), de preferência da bibliografia do edital;
- pedido claro: ANULAÇÃO da questão ou ALTERAÇÃO do gabarito para a alternativa X;
- linguagem técnica e respeitosa, sem ironia, sem desabafo e sem identificação do candidato no corpo do texto;
- sem pedir revisão de nota ou "recurso de recurso".
Motivos que costumam justificar recurso: duas ou mais alternativas corretas; nenhuma alternativa correta; gabarito contrário à bibliografia indicada; enunciado ambíguo, com erro material ou que induz a erro; conteúdo fora do edital.
Motivos que NÃO justificam: discordar da interpretação sem fonte; alegar que a questão era difícil; erro de marcação do candidato.`;

function hoje() {
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

async function lead(req, res) {
  const { nome, contato, concurso, consent, origem } = req.body || {};
  if (!nome || !contato || !consent)
    return res.status(400).json({ error: 'Preencha nome, e-mail ou WhatsApp e aceite o aviso.' });
  const c = String(contato).trim().toLowerCase().slice(0, 120);
  try {
    const ex = await buscar({ contato: c });
    const d = ex ? ex.data : {};
    const it = await salvar(ex && ex.id, Object.assign({}, d, {
      title: String(nome).slice(0, 120), contato: c,
      concurso: String(concurso || d.concurso || '').slice(0, 160), consent: true,
      usosDia: d.usosDia || 0, totalUsos: d.totalUsos || 0, dia: d.dia || '',
      origem: Array.from(new Set(String((d.origem || '') + ',' + (origem || 'recursos')).split(',').filter(Boolean))).join(',')
    }));
    return res.status(200).json({ ok: true, id: it.id });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: 'Não foi possível concluir o cadastro.' });
  }
}

async function analisar(req, res) {
  const { id, imagem, mime, banca, marcada, gabarito, limite, obs } = req.body || {};
  if (!id || !imagem) return res.status(400).json({ error: 'Envie a foto da questão.' });

  let l;
  try { l = await buscar({ _id: String(id) }); } catch (e) { console.error(e); return res.status(500).json({ error: 'Erro ao verificar o cadastro. Tente de novo.' }); }
  if (!l) return res.status(401).json({ error: 'Faça o cadastro rápido para usar.' });
  const d = hoje();
  const usos = l.data.dia === d ? l.data.usosDia || 0 : 0;
  if (usos >= LIMITE_DIA)
    return res.status(429).json({ error: `Você já usou as ${LIMITE_DIA} análises de hoje. Volte amanhã!` });

  const prompt = `Você é especialista em concursos públicos de Pedagogia e Educação no Brasil e redige recursos para bancas.
Analise a questão na imagem (enunciado, alternativas e, se houver, o gabarito).
Dados informados pela candidata: banca: ${banca || 'não informada'}; alternativa marcada: ${marcada || 'não informada'}; gabarito preliminar: ${gabarito || 'veja a imagem ou não informado'}; limite de caracteres do sistema da banca: ${limite || 'não informado'}; observação: ${obs || 'nenhuma'}.

MOTIVO APONTADO PELA CANDIDATA (leve muito a sério e confira na imagem): ${obs ? obs.slice(0, 1500) : 'não informado'}

${REGRAS}

Tarefa (antes de tudo, faça uma checagem formal da questão):
0. Verifique vícios de forma, que costumam anular questões: o enunciado ou a alternativa fala em "termo destacado", "em negrito" ou "sublinhado" e o termo NÃO está destacado na imagem (ou o destaque está em outra palavra); trecho citado diferente do texto-base; alternativas repetidas; erro de digitação que muda o sentido; enunciado que pede "correta" mas há duas ou nenhuma; conteúdo fora do edital. Se encontrar vício, isso pesa a favor de ANULAÇÃO.

1. Resuma em uma ou duas frases, com suas palavras, o tema e o comando da questão (não copie o texto da prova).
2. Resolva a questão com base na literatura pedagógica e na legislação educacional brasileira, e diga qual alternativa está correta.
3. Se o gabarito preliminar não foi informado nem aparece na imagem, NÃO presuma que a banca acertou: use veredito "talvez", diga no motivo qual alternativa está correta e que, se o gabarito da banca for outro, cabe recurso; e redija o recurso defendendo a alternativa correta. Nos demais casos, decida se cabe recurso: "cabe" (há motivo forte e fundamentável), "talvez" (há argumento, mas a chance é menor) ou "nao_cabe" (o gabarito está correto). Seja honesta: se o gabarito estiver certo, diga que não cabe e explique por quê, de forma acolhedora.
4. Se for "cabe" ou "talvez", redija o recurso pronto para colar no sistema da banca, em português formal e impessoal, sem identificar a candidata, nesta estrutura (use os rótulos):
QUESTÃO: nº ___ (deixe a lacuna)
PEDIDO: anulação da questão OU alteração do gabarito de X para Y.
FUNDAMENTAÇÃO: 2 a 4 parágrafos curtos, com argumentação lógica que mostre por que o gabarito está errado ou por que a questão tem vício (duas corretas, nenhuma correta, ambiguidade, conteúdo fora do edital).
REFERÊNCIAS: 1 a 3 referências em formato ABNT simples.
Regras de fonte: prefira legislação (Constituição Federal, LDB 9.394/1996, ECA, BNCC, DCNEI, LBI) e documentos oficiais citando artigo; cite livro só quando tiver certeza absoluta do autor e do título exato; nunca invente página, edição ou citação literal. Revise a ortografia. Respeite o limite de caracteres se informado. Escreva com suas próprias palavras, sem copiar trechos longos da prova ou de livros.
5. Dê até 3 dicas curtas de envio.
O motivo deve ser coerente com o veredito (não diga que cabe e depois que não se justifica). Nunca use travessão (—). Responda somente no JSON pedido.`;

  const body = {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: mime || 'image/jpeg', data: imagem } }] }],
    generationConfig: {
      temperature: 0.3,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          questao: { type: 'STRING' },
          alternativa_correta: { type: 'STRING' },
          veredito: { type: 'STRING', enum: ['cabe', 'talvez', 'nao_cabe'] },
          motivo: { type: 'STRING', description: 'No máximo 3 frases, coerente com o veredito.' },
          tipo_pedido: { type: 'STRING' },
          recurso: { type: 'STRING' },
          dicas: { type: 'ARRAY', items: { type: 'STRING' } }
        },
        required: ['questao', 'veredito', 'motivo']
      }
    }
  };

  const MODELOS = ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  const inicio = Date.now();
  let out = null, det = '';
  for (const m of MODELOS) {
    if (Date.now() - inicio > 40000) break;
    let r;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), 28000);
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify(m.includes('lite') ? body : Object.assign({}, body, { generationConfig: Object.assign({}, body.generationConfig, { thinkingConfig: { thinkingLevel: 'low' } }) }))
      });
    } catch (e) { clearTimeout(tm); det = String(e); console.error('gemini', m, det); continue; }
    if (!r.ok) {
      clearTimeout(tm);
      det = r.status + ' ' + (await r.text()).slice(0, 200);
      console.error('gemini', m, det);
      if (![400, 403, 404, 429, 500, 503].includes(r.status)) break;
      continue;
    }
    const j = await r.json().catch(() => ({}));
    clearTimeout(tm);
    const cand = j?.candidates?.[0];
    const txt = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    try {
      const a = txt.indexOf('{'), b = txt.lastIndexOf('}');
      out = JSON.parse(txt.slice(a, b + 1));
      break;
    } catch (e) {
      det = 'parse ' + (cand?.finishReason || '');
      console.error('parse', m, cand?.finishReason, txt.slice(0, 300));
    }
  }
  if (!out) {
    const cheio = /429|503/.test(det);
    return res.status(503).json({ error: cheio ? 'A IA está muito procurada agora. Tente de novo em 1 minuto.' : 'Não consegui analisar esta questão. Tente uma foto mais nítida, só com a questão.' });
  }

  try { await salvar(l.id, Object.assign({}, l.data, { dia: d, usosDia: usos + 1, totalUsos: (l.data.totalUsos || 0) + 1 })); } catch (e) { console.error(e); }
  out.restantes = LIMITE_DIA - usos - 1;
  return res.status(200).json(out);
}


async function gemini(parts, schema, maxMs, lista, porModelo) {
  const MODELOS = lista || ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
  const inicio = Date.now();
  let det = '';
  for (const m of MODELOS) {
    if (Date.now() - inicio > (maxMs || 40000)) break;
    const ctl = new AbortController();
    const tm = setTimeout(() => ctl.abort(), porModelo || 30000);
    const gc = { temperature: 0.2, maxOutputTokens: 8192, responseMimeType: 'application/json', responseSchema: schema };
    if (!m.includes('lite')) gc.thinkingConfig = { thinkingLevel: 'low' };
    let r;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST', signal: ctl.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: gc })
      });
    } catch (e) { clearTimeout(tm); det = String(e); console.error('gemini', m, det); continue; }
    if (!r.ok) { clearTimeout(tm); det = r.status + ' ' + (await r.text()).slice(0, 200); console.error('gemini', m, det); continue; }
    const j = await r.json().catch(() => ({}));
    clearTimeout(tm);
    const cand = j?.candidates?.[0];
    const txt = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    try { const a = txt.indexOf('{'), b = txt.lastIndexOf('}'); return { ok: JSON.parse(txt.slice(a, b + 1)) }; }
    catch (e) { det = 'parse ' + (cand?.finishReason || ''); console.error('parse', m, det); }
  }
  return { erro: /429|503/.test(det) ? 'cheio' : 'falha' };
}

const LIMITE_FOTOS = 15;
async function caderno(req, res) {
  const { id, imagem, mime, concurso } = req.body || {};
  if (!id || !imagem) return res.status(400).json({ error: 'Envie a foto da página.' });
  let l;
  try { l = await buscar({ _id: String(id) }); } catch (e) { return res.status(500).json({ error: 'Erro ao verificar o cadastro.' }); }
  if (!l) return res.status(401).json({ error: 'Faça o cadastro rápido para usar.' });
  const d = hoje();
  const fotos = l.data.cadDia === d ? l.data.cadFotos || 0 : 0;
  if (fotos >= LIMITE_FOTOS) return res.status(429).json({ error: `Você já enviou ${LIMITE_FOTOS} fotos hoje. Volte amanhã!` });

  const prompt = `Esta é a foto de uma página de caderno de prova de concurso público brasileiro${concurso ? ' (' + String(concurso).slice(0, 120) + ')' : ''}.
Para CADA questão de múltipla escolha completamente visível na foto:
- numero: o número da questão (inteiro);
- materia: a disciplina provável (ex.: Língua Portuguesa, Matemática, Conhecimentos Pedagógicos, Legislação, Informática, Conhecimentos Gerais);
- tema: tema em até 8 palavras, com suas palavras;
- resposta: a letra da alternativa correta que VOCÊ calcula, resolvendo a questão com cuidado e de forma independente: IGNORE totalmente a marcação da candidata ao decidir (ela pode ter errado). Analise cada alternativa antes de escolher. Em Matemática, faça a conta. Em Língua Portuguesa, aplique a norma-padrão e o Acordo Ortográfico vigente (ex.: "ideia" e "assembleia" não têm mais acento) e confira se o termo citado como destacado está mesmo destacado;
- confianca: "alta", "media" ou "baixa" (baixa se a foto estiver ilegível, se faltar texto-base, se houver duas plausíveis ou vício na questão; em Língua Portuguesa e Matemática, use no máximo "media");
- marcada: a letra que a candidata marcou à caneta/lápis no caderno (X, círculo, risco), ou "" se não houver marca visível;
- obs: até 15 palavras, só se houver algo relevante (ex.: possível questão anulável, texto-base em outra página).
Ignore questões cortadas pela metade. Não copie o texto da prova. Responda só no JSON.`;
  const schema = { type: 'OBJECT', properties: { legivel: { type: 'BOOLEAN' }, questoes: { type: 'ARRAY', items: { type: 'OBJECT', properties: {
    numero: { type: 'INTEGER' }, materia: { type: 'STRING' }, tema: { type: 'STRING' }, resposta: { type: 'STRING' },
    confianca: { type: 'STRING', enum: ['alta', 'media', 'baixa'] }, marcada: { type: 'STRING' }, obs: { type: 'STRING' } },
    required: ['numero', 'resposta', 'confianca'] } } }, required: ['questoes'] };
  const g = await gemini([{ text: prompt }, { inline_data: { mime_type: mime || 'image/jpeg', data: imagem } }], schema, 30000, ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'], 26000);
  if (!g.ok) return res.status(503).json({ error: g.erro === 'cheio' ? 'A IA está muito procurada agora. Tente esta foto de novo em 1 minuto.' : 'Não consegui ler esta foto. Tente outra mais nítida e bem iluminada.' });
  try { await salvar(l.id, Object.assign({}, l.data, { cadDia: d, cadFotos: fotos + 1, cadTotal: (l.data.cadTotal || 0) + 1 })); } catch (e) { console.error(e); }
  const out = g.ok; out.fotosRestantes = LIMITE_FOTOS - fotos - 1;
  return res.status(200).json(out);
}

const handler = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  const acao = (req.body || {}).acao;
  if (acao === 'lead') return lead(req, res);
  if (acao === 'analisar') return analisar(req, res);
  if (acao === 'caderno') return caderno(req, res);
  return res.status(400).json({ error: 'Ação inválida' });
};

module.exports = handler;
module.exports.config = { maxDuration: 60 };
