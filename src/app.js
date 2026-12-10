// Rotas HTTP do backend de entregas. Toda rota (exceto /saude e /webhook) exige ADMIN_TOKEN.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extensao');
const MIME = { '.json': 'application/json; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS', 'access-control-allow-headers': 'authorization,content-type,x-admin-token', 'access-control-max-age': '600' };
import { ZlHubError } from './zlhub.js';

export const STATUS = { D: 'Distribuindo', G: 'Aguardando aceite', A: 'Aceita', S: 'Em espera', E: 'Em andamento', F: 'Finalizada', N: 'Não atendida', C: 'Cancelada', P: 'Pendente' };
const FORMAS = ['D', 'B', 'C', 'T', 'V', 'F', 'X', 'P', 'H', 'R'];
const FINAIS = ['F', 'C', 'N'];

class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

function safeEqual(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function need(obj, fields, prefix = '') {
  const faltam = fields.filter((f) => obj?.[f] === undefined || obj?.[f] === null || obj?.[f] === '');
  if (faltam.length) throw new HttpError(400, 'Campos obrigatórios ausentes', { campos: faltam.map((f) => prefix + f) });
}

// Loja de partida: loja_id obrigatório quando há mais de uma loja cadastrada.
function lojaDe(body, cfg) {
  const lojas = cfg.lojas || [];
  if (body.loja_id !== undefined && body.loja_id !== '') {
    const l = lojas.find((x) => String(x.id) === String(body.loja_id));
    if (!l) throw new HttpError(400, 'loja_id não encontrado', { lojas: lojas.map((x) => ({ id: x.id, nome: x.nome })) });
    return l;
  }
  if (lojas.length === 1) return lojas[0];
  throw new HttpError(400, lojas.length ? 'Informe loja_id' : 'Nenhuma loja configurada (variável LOJAS)', { lojas: lojas.map((x) => ({ id: x.id, nome: x.nome })) });
}

function partidaDe(body, cfg) {
  const p = lojaDe(body, cfg);
  need(p, ['endereco', 'bairro', 'cidade', 'estado'], `lojas[${p.id}].`);
  return p;
}

function montarEstimativa(body, cfg) {
  const p = partidaDe(body, cfg);
  const d = body.destino || {};
  need(d, ['endereco', 'bairro', 'cidade', 'estado'], 'destino.');
  const e = {
    endereco_partida: p.endereco, bairro_partida: p.bairro, cidade_partida: p.cidade, estado_partida: p.estado,
    endereco_desejado: d.endereco, bairro_desejado: d.bairro, cidade_desejado: d.cidade, estado_desejado: d.estado,
    com_retorno: !!body.com_retorno,
  };
  if (p.lat && p.lng) Object.assign(e, { lat_partida: String(p.lat), lng_partida: String(p.lng) });
  if (d.lat && d.lng) Object.assign(e, { lat_desejado: String(d.lat), lng_desejado: String(d.lng) });
  if (body.categoria_id !== undefined) e.categoria_id = body.categoria_id;
  if (body.data && body.hora) Object.assign(e, { data: body.data, hora: body.hora });
  return e;
}

function montarEntrega(body, cfg) {
  need(body, ['atendimento_id', 'forma_pagamento', 'categoria_id', 'destino', 'cliente']);
  if (!FORMAS.includes(body.forma_pagamento)) throw new HttpError(400, 'forma_pagamento inválida', { aceitas: FORMAS });
  need(body.cliente, ['nome', 'telefone'], 'cliente.');
  const p = partidaDe(body, cfg);
  const d = body.destino;
  need(d, ['endereco', 'bairro', 'cidade', 'estado'], 'destino.');
  if (body.codigo_confirmacao && !/^(?!0000)\d{4}$/.test(String(body.codigo_confirmacao)))
    throw new HttpError(400, 'codigo_confirmacao deve ter 4 dígitos (0001 a 9999)');

  const parada = {
    endereco_parada: d.endereco, bairro_parada: d.bairro, cidade_parada: d.cidade, estado_parada: d.estado,
    complemento_parada: d.complemento || '', referencia_parada: d.referencia || '',
    id_externo: String(body.atendimento_id),
    observacao_parada: body.observacao || '',
    nome_cliente_parada: body.cliente.nome, telefone_cliente_parada: body.cliente.telefone,
  };
  if (d.lat && d.lng) Object.assign(parada, { lat_parada: String(d.lat), lng_parada: String(d.lng) });
  if (body.valor_cobrar !== undefined) parada.valor_cobrar = Number(body.valor_cobrar);
  if (body.codigo_confirmacao) parada.codigo_confirmacao = String(body.codigo_confirmacao);

  const e = {
    forma_pagamento: body.forma_pagamento,
    categoria_id: body.categoria_id,
    retorno: !!body.com_retorno,
    partida: { endereco: p.endereco, complemento: p.complemento || '', bairro: p.bairro, cidade: p.cidade, estado: p.estado, referencia: p.referencia || '', ...(p.lat && p.lng ? { lat: String(p.lat), lng: String(p.lng) } : {}) },
    paradas: [parada],
  };
  if (cfg.empresaId) e.empresa_id = cfg.empresaId;
  if (body.info_antes_aceite) e.info_antes_aceite = String(body.info_antes_aceite).slice(0, 70);
  if (body.exigir_codigo_confirmacao) e.exigir_codigo_confirmacao = true;
  if (body.data && body.hora) Object.assign(e, { data: body.data, hora: body.hora, antecedencia: body.antecedencia ?? 0 });
  if (body.estimativa) e.estimativas = {
    estimativa_km: body.estimativa.estimativa_km, estimativa_minutos: body.estimativa.estimativa_minutos, estimativa_valor: body.estimativa.estimativa_valor,
  };
  return e;
}

export function createApp({ cfg, zl, store, log = console }) {
  const routes = [];
  const route = (method, pattern, handler, { publico = false } = {}) =>
    routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, publico });

  route('GET', '/saude', () => ({ ok: true }), { publico: true });

  route('GET', '/lojas', () => (cfg.lojas || []).map(({ id, nome, endereco, bairro, cidade, estado }) => ({ id, nome, endereco, bairro, cidade, estado })));

  route('POST', '/cotar', async ({ body }) => {
    const loja = lojaDe(body, cfg);
    return { loja: { id: loja.id, nome: loja.nome }, ...(await zl.estimativa(montarEstimativa(body, cfg))) };
  });

  route('POST', '/pedidos', async ({ body }) => {
    if (!body?.estimativa && !body?.sem_cotacao) throw new HttpError(400, 'Cote antes de pedir: envie "estimativa" (resposta de /cotar)');
    const payload = montarEntrega(body, cfg);
    const ativo = store.findAtivoPorAtendimento(body.atendimento_id);
    if (ativo && !body.permitir_outro) throw new HttpError(409, 'Já existe entrega ativa para este atendimento', { pedido: ativo });
    const r = await zl.abrirEntrega(payload);
    const idMch = r?.id_mch != null ? String(r.id_mch) : null;
    if (!idMch) throw new HttpError(502, 'ZL Hub não devolveu id_mch', { resposta: r });
    const agora = new Date().toISOString();
    return store.addPedido({
      id_mch: idMch, atendimento_id: String(body.atendimento_id), loja_id: String(lojaDe(body, cfg).id), cliente: body.cliente, destino: body.destino,
      forma_pagamento: body.forma_pagamento, categoria_id: body.categoria_id, valor_cobrar: body.valor_cobrar ?? null,
      estimativa: body.estimativa || null, programada: !!(body.data && body.hora),
      status: 'P', status_nome: STATUS.P, criado_por: body.criado_por || 'admin', criado_em: agora, atualizado_em: agora,
    });
  });

  route('GET', '/pedidos', ({ query }) => store.listPedidos({ status: query.get('status') || undefined, atendimento_id: query.get('atendimento_id') || undefined, loja_id: query.get('loja_id') || undefined, limit: Number(query.get('limit')) || 100 }));

  route('GET', '/pedidos/:id', async ({ params, query }) => {
    const p = store.getPedido(params.id);
    if (!p) throw new HttpError(404, 'Pedido não encontrado');
    if (query.get('atualizar') !== '0' && !FINAIS.includes(p.status)) await atualizarStatus(p.id_mch);
    return { ...store.getPedido(params.id), eventos: store.listEventos(params.id) };
  });

  route('GET', '/pedidos/:id/posicao', async ({ params }) => {
    if (!store.getPedido(params.id)) throw new HttpError(404, 'Pedido não encontrado');
    return zl.posicaoEntregador(params.id);
  });

  route('POST', '/pedidos/:id/cancelar', async ({ params, body }) => {
    const p = store.getPedido(params.id);
    if (!p) throw new HttpError(404, 'Pedido não encontrado');
    if (FINAIS.includes(p.status)) throw new HttpError(409, `Entrega já ${STATUS[p.status].toLowerCase()}`);
    need(body, ['motivo']);
    const r = await zl.cancelarEntrega(p.id_mch);
    return store.updatePedido(p.id_mch, { status: 'C', status_nome: STATUS.C, motivo_cancelamento: body.motivo, resposta_cancelamento: r });
  });

  route('POST', '/admin/registrar-webhook', async ({ body }) => {
    need(body, ['base_url']);
    const url = body.base_url.replace(/\/$/, '') + '/webhook/' + cfg.webhookSecret;
    await zl.registrarWebhook(url);
    return { registrado: true, url: url.replace(cfg.webhookSecret, '***') };
  });

  // Webhook da ZL Hub: formato não documentado. Guarda o bruto e confirma o status na API.
  route('POST', '/webhook/:secret', async ({ params, body }) => {
    if (!cfg.webhookSecret || !safeEqual(params.secret, cfg.webhookSecret)) throw new HttpError(404, 'Não encontrado');
    const idMch = String(body?.id_mch ?? body?.solicitacao_id ?? body?.response?.id_mch ?? '');
    store.addEvento({ id_mch: idMch || null, origem: 'webhook', payload: body });
    if (idMch && store.getPedido(idMch)) await atualizarStatus(idMch).catch((e) => log.error('webhook/status', e.message));
    return { recebido: true };
  }, { publico: true });

  async function atualizarStatus(idMch) {
    const s = await zl.statusEntrega(idMch);
    const p = store.getPedido(idMch);
    if (s?.status && s.status !== p.status) store.addEvento({ id_mch: idMch, origem: 'status', de: p.status, para: s.status, fase: s.fase ?? null });
    return store.updatePedido(idMch, { status: s?.status ?? p.status, status_nome: STATUS[s?.status] || p.status_nome, fase: s?.fase ?? null, detalhe_status: s });
  }

  return async function handle(req, res) {
    const url = new URL(req.url, 'http://local');
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', ...CORS }); res.end(JSON.stringify(obj)); };
    if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
    // Arquivos da extensão do omni (públicos: o manifest e o HTML não têm segredo).
    if (req.method === 'GET' && url.pathname.startsWith('/ext/')) {
      const rel = path.normalize(decodeURIComponent(url.pathname.slice(5))).replace(/^(\.\.[/\\])+/, '');
      const file = path.join(EXT_DIR, rel);
      if (file.startsWith(EXT_DIR + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', ...CORS });
        return res.end(fs.readFileSync(file));
      }
      return send(404, { ok: false, erro: 'Arquivo não encontrado' });
    }
    try {
      const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
      if (!r) throw new HttpError(404, 'Rota não encontrada');
      if (!r.publico) {
        const auth = req.headers['x-admin-token'] || req.headers.authorization || '';
        if (!cfg.adminToken || !safeEqual(auth.replace(/^Bearer\s+/i, '').trim(), cfg.adminToken)) throw new HttpError(401, 'Não autorizado');
      }
      let body = {};
      if (req.method === 'POST') {
        let raw = '';
        for await (const c of req) { raw += c; if (raw.length > 1e6) throw new HttpError(413, 'Corpo muito grande'); }
        try { body = raw ? JSON.parse(raw) : {}; } catch { throw new HttpError(400, 'JSON inválido'); }
      }
      const out = await r.handler({ body, query: url.searchParams, params: url.pathname.match(r.re).groups || {} });
      send(200, { ok: true, data: out });
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { ok: false, erro: e.message, ...e.extra });
      if (e instanceof ZlHubError) return send(e.status === 400 || e.status === 404 || e.status === 504 ? e.status : 502, { ok: false, erro: e.message, origem: 'zlhub', status_zlhub: e.status, detalhe: e.body });
      log.error(e);
      send(500, { ok: false, erro: 'Erro interno' });
    }
  };
}
