import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createZlHub, extractToken } from '../src/zlhub.js';
import { createStore } from '../src/store.js';
import { createApp } from '../src/app.js';

const ADMIN = 'a'.repeat(32);

// Simulador da ZL Hub
function fakeZl() {
  const calls = [];
  let status = 'D';
  let tokenN = 0;
  const fetchImpl = async (url, opts) => {
    const path = new URL(url).pathname.slice(1);
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ path, body, auth: opts.headers.authorization, query: new URL(url).search });
    const r = (code, obj) => ({ status: code, text: async () => JSON.stringify(obj) });
    if (path === 'token') return body.api_key === 'k' ? r(200, { token: 'T' + ++tokenN }) : r(401, { message: 'Falha na autenticação' });
    if (opts.headers.authorization !== 'T' + tokenN) return r(401, { success: false, errors: [{ code: 'B4', message: 'Não autorizado' }] });
    if (path === 'estimativa') return r(200, { success: true, response: { estimativa_valor: 12.5, estimativa_minutos: 9, estimativa_km: 3.1 } });
    if (path === 'abrir_entrega') return r(200, { success: true, response: { id_mch: 140 } });
    if (path === 'status_entrega') return r(200, { success: true, response: { status, fase: 'x' } });
    if (path === 'posicao_entregador') return r(200, { success: true, response: { lat_condutor: '-1', lng_condutor: '-2', condutor_id: '5' } });
    if (path === 'cancelar_entrega') return r(200, { success: true, response: { status: 'success' } });
    if (path === 'webhook_entrega') return r(200, { success: true });
    return r(404, {});
  };
  return { calls, fetchImpl, setStatus: (s) => { status = s; }, expire: () => { tokenN++; } };
}

async function setup() {
  const z = fakeZl();
  const zl = createZlHub({ baseUrl: 'http://zl.test', apiKey: 'k', fetchImpl: z.fetchImpl });
  const cfg = { adminToken: ADMIN, webhookSecret: 'segredo', lojas: [{ id: 'l1', nome: 'Loja 1', endereco: 'Rua A, 1', bairro: 'Centro', cidade: 'Montes Claros', estado: 'MG' }, { id: 'l2', nome: 'Loja 2', endereco: 'Rua C, 3', bairro: 'Major Prates', cidade: 'Montes Claros', estado: 'MG' }] };
  const server = http.createServer(createApp({ cfg, zl, store: createStore(null), log: { error() {} } }));
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const req = async (method, path, body, token = ADMIN) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  return { z, req, base, close: () => server.close() };
}

const destino = { endereco: 'Rua B, 2', bairro: 'Jaraguá', cidade: 'Montes Claros', estado: 'MG' };
const pedido = (extra = {}) => ({ loja_id: 'l1', atendimento_id: '999', forma_pagamento: 'X', categoria_id: 3, destino, cliente: { nome: 'Fulano', telefone: '38999999999' }, estimativa: { estimativa_valor: 12.5, estimativa_minutos: 9, estimativa_km: 3.1 }, ...extra });

test('extractToken aceita formatos comuns', () => {
  assert.equal(extractToken({ token: 'a' }), 'a');
  assert.equal(extractToken({ response: { access_token: 'b' } }), 'b');
  assert.equal(extractToken({ message: 'x' }), null);
});

test('rotas exigem token de administrador', async () => {
  const t = await setup();
  assert.equal((await t.req('GET', '/pedidos', null, null)).status, 401);
  assert.equal((await t.req('GET', '/pedidos', null, 'errado')).status, 401);
  assert.equal((await t.req('GET', '/saude', null, null)).status, 200);
  const base = t.base;
  assert.equal((await fetch(base + '/pedidos', { headers: { 'x-admin-token': ADMIN } })).status, 200);
  t.close();
});

test('cotar usa a loja escolhida e repassa a estimativa', async () => {
  const t = await setup();
  const r = await t.req('POST', '/cotar', { loja_id: 'l1', destino, categoria_id: 3 });
  assert.equal(r.json.data.loja.nome, 'Loja 1');
  assert.equal(r.status, 200);
  assert.equal(r.json.data.estimativa_valor, 12.5);
  const c = t.z.calls.find((x) => x.path === 'estimativa');
  assert.equal(c.body.endereco_partida, 'Rua A, 1');
  assert.equal(c.body.bairro_desejado, 'Jaraguá');
  assert.equal(c.auth, 'T1');
  t.close();
});

test('cotar valida destino', async () => {
  const t = await setup();
  const r = await t.req('POST', '/cotar', { loja_id: 'l1', destino: { endereco: 'x' } });
  assert.equal(r.status, 400);
  assert.deepEqual(r.json.campos, ['destino.bairro', 'destino.cidade', 'destino.estado']);
  t.close();
});

test('pedido: exige cotação, cria, bloqueia duplicado, cancela', async () => {
  const t = await setup();
  assert.equal((await t.req('POST', '/pedidos', pedido({ estimativa: undefined }))).status, 400);
  const r = await t.req('POST', '/pedidos', pedido());
  assert.equal(r.status, 200);
  assert.equal(r.json.data.id_mch, '140');
  const enviado = t.z.calls.find((x) => x.path === 'abrir_entrega').body;
  assert.equal(enviado.paradas[0].id_externo, '999');
  assert.equal(enviado.estimativas.estimativa_valor, 12.5);
  assert.equal((await t.req('POST', '/pedidos', pedido())).status, 409);

  const g = await t.req('GET', '/pedidos/140');
  assert.equal(g.json.data.status, 'D');
  assert.equal(g.json.data.status_nome, 'Distribuindo');

  assert.equal((await t.req('POST', '/pedidos/140/cancelar', {})).status, 400);
  const c = await t.req('POST', '/pedidos/140/cancelar', { motivo: 'teste' });
  assert.equal(c.json.data.status, 'C');
  assert.equal((await t.req('POST', '/pedidos/140/cancelar', { motivo: 'de novo' })).status, 409);
  t.close();
});

test('forma de pagamento inválida e código de confirmação', async () => {
  const t = await setup();
  assert.equal((await t.req('POST', '/pedidos', pedido({ forma_pagamento: 'Z' }))).status, 400);
  assert.equal((await t.req('POST', '/pedidos', pedido({ codigo_confirmacao: '0000' }))).status, 400);
  t.close();
});

test('token vencido é renovado após 401', async () => {
  const t = await setup();
  await t.req('POST', '/cotar', { loja_id: 'l1', destino });
  t.z.expire();
  const r = await t.req('POST', '/cotar', { loja_id: 'l1', destino });
  assert.equal(r.status, 200);
  t.close();
});

test('webhook: segredo errado 404; certo atualiza status', async () => {
  const t = await setup();
  await t.req('POST', '/pedidos', pedido());
  assert.equal((await t.req('POST', '/webhook/errado', { id_mch: 140 }, null)).status, 404);
  t.z.setStatus('E');
  assert.equal((await t.req('POST', '/webhook/segredo', { id_mch: 140 }, null)).status, 200);
  const g = await t.req('GET', '/pedidos/140?atualizar=0');
  assert.equal(g.json.data.status, 'E');
  assert.ok(g.json.data.eventos.some((e) => e.origem === 'webhook'));
  t.close();
});

test('posição do entregador', async () => {
  const t = await setup();
  await t.req('POST', '/pedidos', pedido());
  const r = await t.req('GET', '/pedidos/140/posicao');
  assert.equal(r.json.data.lat_condutor, '-1');
  t.close();
});

test('várias lojas: exige loja_id, valida e usa a loja certa', async () => {
  const t = await setup();
  const sem = await t.req('POST', '/cotar', { destino });
  assert.equal(sem.status, 400);
  assert.equal(sem.json.lojas.length, 2);
  assert.equal((await t.req('POST', '/cotar', { loja_id: 'x', destino })).status, 400);
  await t.req('POST', '/cotar', { loja_id: 'l2', destino });
  assert.equal(t.z.calls.filter((c) => c.path === 'estimativa').at(-1).body.bairro_partida, 'Major Prates');
  const p = await t.req('POST', '/pedidos', pedido({ loja_id: 'l2' }));
  assert.equal(p.json.data.loja_id, 'l2');
  assert.equal(t.z.calls.find((c) => c.path === 'abrir_entrega').body.partida.endereco, 'Rua C, 3');
  assert.equal((await t.req('GET', '/pedidos?loja_id=l1')).json.data.length, 0);
  assert.equal((await t.req('GET', '/lojas')).json.data.length, 2);
  t.close();
});

test('chave ZL Hub recusada vira 502 (não confunde com ADMIN_TOKEN)', async () => {
  const z = fakeZl();
  const zl = createZlHub({ baseUrl: 'http://zl.test', apiKey: 'errada', fetchImpl: z.fetchImpl });
  const cfg = { adminToken: ADMIN, lojas: [{ id: 'l1', nome: 'L', endereco: 'R', bairro: 'B', cidade: 'C', estado: 'MG' }] };
  const server = http.createServer(createApp({ cfg, zl, store: createStore(null), log: { error() {} } }));
  await new Promise((r) => server.listen(0, r));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/cotar`, { method: 'POST', headers: { authorization: 'Bearer ' + ADMIN }, body: JSON.stringify({ destino }) });
  const j = await res.json();
  assert.equal(res.status, 502);
  assert.equal(j.origem, 'zlhub');
  assert.equal(j.status_zlhub, 401);
  server.close();
});

test('auto: descobre que a ZL Hub exige Bearer', async () => {
  const fetchImpl = async (url, opts) => {
    const path = new URL(url).pathname.slice(1);
    const r = (code, obj) => ({ status: code, text: async () => JSON.stringify(obj) });
    if (path === 'token') return r(200, { success: true, response: { token: 'XYZ' } });
    return opts.headers.authorization === 'Bearer XYZ' ? r(200, { success: true, response: { estimativa_valor: 1 } }) : r(401, { mensagem: 'Falha na autenticação' });
  };
  const logs = [];
  const zl = createZlHub({ baseUrl: 'http://zl.test', apiKey: 'k', fetchImpl, log: { info: (m) => logs.push(m) } });
  assert.equal((await zl.estimativa({})).estimativa_valor, 1);
  assert.ok(logs.some((m) => m.includes('bearer')));
  assert.ok(logs.some((m) => m.includes('response.token:string(3)')));
  assert.ok(!logs.join().includes('XYZ'));
  const r2 = await zl.estimativa({});
  assert.equal(r2.estimativa_valor, 1);
});

test('extensão: manifest e HTML públicos com CORS; sem path traversal', async () => {
  const t = await setup();
  const m = await fetch(t.base + '/ext/manifest.json');
  assert.equal(m.status, 200);
  assert.equal(m.headers.get('access-control-allow-origin'), '*');
  const j = await m.json();
  assert.equal(j.manifestVersion, 1);
  assert.equal(j.contributions[0].type, 'chatPanel');
  assert.equal((await fetch(t.base + '/ext/painel.html')).status, 200);
  assert.equal((await fetch(t.base + '/ext/..%2Fsrc%2Fapp.js')).status, 404);
  assert.equal((await fetch(t.base + '/ext/../package.json')).status, 404);
  const o = await fetch(t.base + '/cotar', { method: 'OPTIONS' });
  assert.equal(o.status, 204);
  assert.match(o.headers.get('access-control-allow-headers'), /x-admin-token/);
  t.close();
});

test('filtra pedidos por atendimento', async () => {
  const t = await setup();
  await t.req('POST', '/pedidos', pedido());
  assert.equal((await t.req('GET', '/pedidos?atendimento_id=999')).json.data.length, 1);
  assert.equal((await t.req('GET', '/pedidos?atendimento_id=1')).json.data.length, 0);
  t.close();
});

test('ZL Hub fora do ar: tenta 2 vezes e devolve 504 com mensagem clara', async () => {
  let n = 0;
  const fetchImpl = async () => { n++; const e = new TypeError('fetch failed'); e.cause = { code: 'UND_ERR_CONNECT_TIMEOUT' }; throw e; };
  const zl = createZlHub({ baseUrl: 'http://zl.test', apiKey: 'k', fetchImpl, log: {} });
  const cfg = { adminToken: ADMIN, lojas: [{ id: 'l1', nome: 'L', endereco: 'R', bairro: 'B', cidade: 'C', estado: 'MG' }] };
  const server = http.createServer(createApp({ cfg, zl, store: createStore(null), log: { error() {} } }));
  await new Promise((r) => server.listen(0, r));
  const res = await fetch(`http://127.0.0.1:${server.address().port}/cotar`, { method: 'POST', headers: { authorization: 'Bearer ' + ADMIN }, body: JSON.stringify({ destino }) });
  const j = await res.json();
  assert.equal(res.status, 504);
  assert.match(j.erro, /não respondeu.*UND_ERR_CONNECT_TIMEOUT/);
  assert.equal(n, 2);
  server.close();
});
