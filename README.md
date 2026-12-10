# backend-entregas

Backend entre o omni Nature Farm e a API de entregas ZL Hub. Desenho completo: `docs/integracao-entregas-zlhub.md` no repositório consultoria-naturefarm.

**Fase atual:** uso restrito ao administrador/desenvolvedor. Toda rota exige `Authorization: Bearer <ADMIN_TOKEN>` (ou `X-Admin-Token: <ADMIN_TOKEN>`); nada está exposto aos atendentes.

## Rodar

Requer Node 20+ e não tem dependências externas.

```bash
cp .env.example .env   # preencher ADMIN_TOKEN, ZLHUB_API_KEY, WEBHOOK_SECRET e a partida
npm start
npm test               # testes com simulador da ZL Hub (não chama a API real)
```

## Deploy (Doca)

Build pelo `Dockerfile` da raiz. Porta `3000`, verificação em `/saude`.

- Variáveis no painel do Doca: `ADMIN_TOKEN` (mín. 24 caracteres), `ZLHUB_API_KEY`, `WEBHOOK_SECRET`, `LOJAS` (opcional: `ZLHUB_EMPRESA_ID`).
- `LOJAS` é uma lista JSON em uma linha; cada loja tem `id`, `nome`, `endereco`, `bairro`, `cidade`, `estado` e, opcionais, `complemento`, `referencia`, `lat`, `lng`. Exemplo em `.env.example`. O serviço não sobe se a lista estiver inválida.
- Montar volume persistente em `/data` (pedidos ficam em `/data/entregas.json`); sem volume, os pedidos somem a cada deploy.
- Depois do primeiro deploy: `POST /admin/registrar-webhook` com `{"base_url":"https://<domínio-no-doca>"}`.

## Extensão do omni

Arquivos em `extensao/`, servidos pelo próprio backend em `/ext/` (com CORS, exigido pelo omni):

- Manifest: `https://<domínio>/ext/manifest.json`
- Aba **Entrega** no painel lateral do atendimento (`chatPanel` → `painel.html`): escolher loja, preencher destino, cotar, confirmar o pedido, acompanhar e cancelar.
- Config da instalação: `token` (secret) = valor do `ADMIN_TOKEN`.
- Fase 1: instalar com `filters.include.userIds` só com o administrador.

## Rotas

| Método | Rota | O quê |
|---|---|---|
| GET | `/saude` | Verificação (pública) |
| GET | `/lojas` | Lojas cadastradas |
| POST | `/cotar` | Estimativa: `{loja_id, destino:{endereco,bairro,cidade,estado,lat?,lng?}, categoria_id?, com_retorno?, data?, hora?}` |
| POST | `/pedidos` | Abre entrega: `{loja_id, atendimento_id, forma_pagamento, categoria_id, destino, cliente:{nome,telefone}, estimativa, valor_cobrar?, observacao?, codigo_confirmacao?, exigir_codigo_confirmacao?, info_antes_aceite?, data?, hora?}` |
| GET | `/pedidos?status=&loja_id=&atendimento_id=&limit=` | Lista pedidos registrados |
| GET | `/pedidos/:id_mch` | Pedido + eventos (consulta status na ZL Hub, exceto `?atualizar=0`) |
| GET | `/pedidos/:id_mch/posicao` | Posição do entregador |
| POST | `/pedidos/:id_mch/cancelar` | `{motivo}` — bloqueado se finalizada/cancelada/não atendida |
| POST | `/admin/registrar-webhook` | `{base_url}` — registra `<base_url>/webhook/<WEBHOOK_SECRET>` na ZL Hub |
| POST | `/webhook/:secret` | Recebe eventos da ZL Hub (pública, protegida pelo segredo na URL) |

## Regras aplicadas

- `loja_id` obrigatório quando há mais de uma loja (com uma só, é opcional).
- Pedido só com cotação (`estimativa` da resposta de `/cotar`).
- Uma entrega ativa por atendimento (409 se houver; `permitir_outro: true` libera).
- `id_externo` da parada = ID do atendimento do omni.
- Token ZL Hub (3 dias) em memória, renovado antes de vencer e após 401.
- Webhook: payload bruto é guardado e o status é confirmado em `/status_entrega` (formato do webhook não documentado).

## Pendências (dependem da ZL Hub / Nature Farm)

- Chave de teste válida: a chave publicada na documentação responde "Falha na autenticação" (testado em 10/12/2026).
- Formato do retorno de `/token` (o código aceita `token`, `access_token`, `response.token`).
- Lista de `categoria_id`, `empresa_id` (`ZLHUB_EMPRESA_ID`), payload do webhook.
- Armazenamento em arquivo JSON serve só para desenvolvimento; trocar por banco antes de abrir aos atendentes.
