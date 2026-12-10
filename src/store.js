// Armazenamento simples em arquivo JSON (fase de desenvolvimento, um único processo).
import fs from 'node:fs';
import path from 'node:path';

export function createStore(file) {
  let db = { pedidos: [], eventos: [] };
  if (file && fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, 'utf8'));

  function save() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
    fs.renameSync(tmp, file);
  }

  return {
    listPedidos: ({ status, loja_id, atendimento_id, limit = 100 } = {}) =>
      db.pedidos.filter((p) => (!status || p.status === status) && (!loja_id || p.loja_id === String(loja_id)) && (!atendimento_id || p.atendimento_id === String(atendimento_id))).slice(-limit).reverse(),
    getPedido: (idMch) => db.pedidos.find((p) => p.id_mch === String(idMch)) || null,
    findAtivoPorAtendimento: (atendimentoId) =>
      db.pedidos.find((p) => p.atendimento_id === String(atendimentoId) && !['F', 'C', 'N'].includes(p.status)) || null,
    addPedido(p) { db.pedidos.push(p); save(); return p; },
    updatePedido(idMch, patch) {
      const p = db.pedidos.find((x) => x.id_mch === String(idMch));
      if (!p) return null;
      Object.assign(p, patch, { atualizado_em: new Date().toISOString() });
      save();
      return p;
    },
    addEvento(e) { db.eventos.push({ ...e, recebido_em: new Date().toISOString() }); db.eventos = db.eventos.slice(-1000); save(); },
    listEventos: (idMch) => db.eventos.filter((e) => !idMch || e.id_mch === String(idMch)),
  };
}
