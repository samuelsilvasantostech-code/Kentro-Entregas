// Cliente da API ZL Hub (https://integracao.zlhub.com.br/doc/)
// Token tem validade de 3 dias: guardado em memória e renovado com folga ou após 401.

const TOKEN_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const RENEW_MARGIN_MS = 6 * 60 * 60 * 1000;

export class ZlHubError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

// A documentação não descreve o corpo de /token: aceita os formatos usuais.
export function extractToken(body) {
  if (!body || typeof body !== 'object') return null;
  const c = [body.token, body.access_token, body.response?.token, body.response?.access_token, body.data?.token];
  return c.find((v) => typeof v === 'string' && v.length > 0) || null;
}

// authScheme: 'auto' (padrão) testa o token puro e, se recusado, 'Bearer <token>'; 'raw' ou 'bearer' fixam o formato.
// Descreve a estrutura de um objeto sem expor valores (para log).
function describe(o, prefix = '') {
  if (!o || typeof o !== 'object') return '';
  return Object.entries(o).map(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? describe(v, prefix + k + '.') : `${prefix}${k}:${typeof v}${typeof v === 'string' ? '(' + v.length + ')' : ''}`)).join(', ');
}

export function createZlHub({ baseUrl, apiKey, fetchImpl = fetch, now = Date.now, authScheme = 'auto', log = console }) {
  let token = null;
  let tokenAt = 0;
  let scheme = authScheme === 'bearer' ? 'bearer' : 'raw';
  const authHeader = () => (scheme === 'bearer' ? 'Bearer ' + token : token);

  async function request(method, path, { body, query, auth = true } = {}) {
    const url = new URL(path, baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
    if (query) for (const [k, v] of Object.entries(query)) url.searchParams.set(k, String(v));
    const headers = { 'content-type': 'application/json', accept: 'application/json' };
    if (auth) { await getToken(); headers.authorization = authHeader(); }
    // Falha de rede (sem resposta): tenta mais uma vez; persistindo, vira erro 504 claro.
    let res;
    for (let tentativa = 1; ; tentativa++) {
      try {
        res = await fetchImpl(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
        break;
      } catch (e) {
        const causa = e?.cause?.code || e?.name || e?.message;
        log.error?.(`ZL Hub sem resposta em ${path} (tentativa ${tentativa}): ${causa}`);
        if (tentativa >= 2) throw new ZlHubError(`ZL Hub não respondeu (${causa}). Tente novamente em instantes.`, 504);
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    const text = await res.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    return { status: res.status, data };
  }

  async function getToken(force = false) {
    if (!force && token && now() - tokenAt < TOKEN_TTL_MS - RENEW_MARGIN_MS) return token;
    if (!apiKey) throw new ZlHubError('ZLHUB_API_KEY não configurada', 500);
    const { status, data } = await request('POST', 'token', { body: { api_key: apiKey }, auth: false });
    const t = status === 200 ? extractToken(data) : null;
    if (status === 200) log.info?.(`ZL Hub /token: campos ${describe(data)}`);
    if (!t) throw new ZlHubError('Falha ao obter token da ZL Hub', status === 200 ? 502 : status, data);
    token = t;
    tokenAt = now();
    return token;
  }

  // Chamada autenticada; em 401 renova o token uma vez e repete.
  async function call(method, path, opts) {
    let r = await request(method, path, opts);
    if (r.status === 401) {
      await getToken(true);
      r = await request(method, path, opts);
    }
    if (r.status === 401 && authScheme === 'auto') {
      scheme = scheme === 'raw' ? 'bearer' : 'raw';
      r = await request(method, path, opts);
      if (r.status !== 401) log.info?.(`ZL Hub: formato de authorization aceito = ${scheme}`);
      else scheme = scheme === 'raw' ? 'bearer' : 'raw';
    }
    if (r.status >= 400 || r.data?.success === false) {
      const msg = r.data?.errors?.[0]?.message || r.data?.message || r.data?.mensagem || `Erro ZL Hub (${r.status})`;
      throw new ZlHubError(msg, r.status >= 400 ? r.status : 502, r.data);
    }
    return r.data?.response ?? r.data;
  }

  return {
    getToken,
    estimativa: (body) => call('POST', 'estimativa', { body }),
    abrirEntrega: (body) => call('POST', 'abrir_entrega', { body }),
    statusEntrega: (idMch) => call('GET', 'status_entrega', { query: { id_mch: idMch } }),
    posicaoEntregador: (idMch) => call('GET', 'posicao_entregador', { query: { id_mch: idMch } }),
    cancelarEntrega: (idMch) => call('POST', 'cancelar_entrega', { body: { id_mch: String(idMch) } }),
    registrarWebhook: (url) => call('POST', 'webhook_entrega', { body: { url } }),
  };
}
