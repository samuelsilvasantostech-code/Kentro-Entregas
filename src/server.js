import http from 'node:http';
import fs from 'node:fs';
import { createZlHub } from './zlhub.js';
import { createStore } from './store.js';
import { createApp } from './app.js';

// Lê .env simples, se existir (sem dependências).
if (fs.existsSync('.env')) for (const l of fs.readFileSync('.env', 'utf8').split('\n')) {
  const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
}
const env = process.env;
// Remove espaços e aspas acidentais em volta dos valores colados no painel.
for (const k of ['ADMIN_TOKEN', 'WEBHOOK_SECRET', 'ZLHUB_API_KEY', 'ZLHUB_BASE_URL', 'ZLHUB_EMPRESA_ID']) {
  if (typeof env[k] === 'string') env[k] = env[k].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
}
const cfg = {
  adminToken: env.ADMIN_TOKEN,
  webhookSecret: env.WEBHOOK_SECRET,
  empresaId: env.ZLHUB_EMPRESA_ID || undefined,
  lojas: carregarLojas(),
};

// LOJAS: JSON com a lista de lojas de partida, ex.:
// [{"id":"centro","nome":"Loja Centro","endereco":"Rua X, 1","bairro":"Centro","cidade":"Montes Claros","estado":"MG","lat":"-16.7","lng":"-43.8"}]
function carregarLojas() {
  if (!env.LOJAS) return [];
  let lojas;
  try { lojas = JSON.parse(env.LOJAS); } catch { console.error('LOJAS não é um JSON válido'); process.exit(1); }
  if (!Array.isArray(lojas)) { console.error('LOJAS deve ser uma lista'); process.exit(1); }
  const ids = new Set();
  for (const l of lojas) {
    const falta = ['id', 'nome', 'endereco', 'bairro', 'cidade', 'estado'].filter((k) => !l[k]);
    if (falta.length) { console.error(`Loja ${l.id ?? '?'} sem: ${falta.join(', ')}`); process.exit(1); }
    if (ids.has(String(l.id))) { console.error(`Loja duplicada: ${l.id}`); process.exit(1); }
    ids.add(String(l.id));
  }
  return lojas;
}
if (!cfg.adminToken || cfg.adminToken.length < 24) { console.error('ADMIN_TOKEN ausente ou curto (mín. 24 caracteres)'); process.exit(1); }

const zl = createZlHub({ baseUrl: env.ZLHUB_BASE_URL || 'https://integracao.zlhub.com.br', apiKey: env.ZLHUB_API_KEY, authScheme: (env.ZLHUB_AUTH_SCHEME || 'auto').toLowerCase() });
const store = createStore(env.DATA_FILE || './data/entregas.json');
const port = Number(env.PORT) || 3000;
http.createServer(createApp({ cfg, zl, store })).listen(port, () =>
  console.log(`backend-entregas na porta ${port} | ADMIN_TOKEN ${cfg.adminToken.length} caracteres | lojas: ${cfg.lojas.map((l) => l.id).join(', ') || 'nenhuma'} | webhook ${cfg.webhookSecret ? 'ok' : 'SEM SEGREDO'} | ZL Hub ${env.ZLHUB_API_KEY ? 'chave ok' : 'SEM CHAVE'}`));
