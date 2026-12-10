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
const cfg = {
  adminToken: env.ADMIN_TOKEN,
  webhookSecret: env.WEBHOOK_SECRET,
  empresaId: env.ZLHUB_EMPRESA_ID || undefined,
  partida: { endereco: env.PARTIDA_ENDERECO, bairro: env.PARTIDA_BAIRRO, cidade: env.PARTIDA_CIDADE, estado: env.PARTIDA_ESTADO, complemento: env.PARTIDA_COMPLEMENTO, referencia: env.PARTIDA_REFERENCIA, lat: env.PARTIDA_LAT, lng: env.PARTIDA_LNG },
};
if (!cfg.adminToken || cfg.adminToken.length < 24) { console.error('ADMIN_TOKEN ausente ou curto (mín. 24 caracteres)'); process.exit(1); }

const zl = createZlHub({ baseUrl: env.ZLHUB_BASE_URL || 'https://integracao.zlhub.com.br', apiKey: env.ZLHUB_API_KEY });
const store = createStore(env.DATA_FILE || './data/entregas.json');
const port = Number(env.PORT) || 3000;
http.createServer(createApp({ cfg, zl, store })).listen(port, () => console.log(`backend-entregas na porta ${port}`));
