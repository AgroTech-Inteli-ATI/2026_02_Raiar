#!/usr/bin/env node
// Cadastra no backend o que o nó de borda precisa para ter as análises aceitas:
// dispositivo, lote, aviário e câmera. Pode ser executado mais de uma vez.
//
// Uso (na raiz do repositório, com o backend no ar):
//   node --env-file=src/backend/.env src/edge/integracao/cadastrar_no.mjs
//
// Os nomes padrão descrevem a bancada com DVR simulado. Para uma instalação real, defina
// RAIAR_NO_HOSTNAME, RAIAR_AVIARIO_NUMERO, RAIAR_AVIARIO_NOME, RAIAR_LOTE_NOME e
// RAIAR_CAMERA_NOME com os dados confirmados pela Raiar.

const env = process.env;
const base = env.RAIAR_BACKEND_URL ?? `http://127.0.0.1:${env.PORT ?? 3000}`;
const token = env.RAIAR_API_TOKEN;
if (!token) {
  console.error('Defina RAIAR_API_TOKEN (por exemplo com --env-file=src/backend/.env).');
  process.exit(1);
}

async function api(method, path, body) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status} ${JSON.stringify(data.error ?? data)}`);
  }
  return data;
}

async function findAll(path) {
  const rows = [];
  for (let offset = 0; ; offset += 100) {
    const page = await api('GET', `${path}?limit=100&offset=${offset}`);
    rows.push(...page.data);
    if (!page.pagination.has_more) return rows;
  }
}

async function ensure(path, match, body) {
  const found = (await findAll(path)).find(match);
  if (found) return { ...found, novo: false };
  return { ...(await api('POST', path, body)), novo: true };
}

const hostname = env.RAIAR_NO_HOSTNAME ?? 'raiar-edge-01';
const aviaryNumber = Number(env.RAIAR_AVIARIO_NUMERO ?? 99);
const aviaryName = env.RAIAR_AVIARIO_NOME ?? 'Aviario simulado (bancada)';
const lotName = env.RAIAR_LOTE_NOME ?? 'Lote simulado (bancada)';
const cameraName = env.RAIAR_CAMERA_NOME ?? 'DVR simulado - camera1';

const raspberry = await ensure('/raspberries', (row) => row.hostname === hostname, {
  name: 'No de borda 01', hostname, model: 'Raspberry Pi 4 Model B Rev 1.1',
});
const lot = await ensure('/lots', (row) => row.name === lotName, { name: lotName });
// O lote só é informado na criação: trocar o lote de um aviário existente tem rota própria
// (POST /aviaries/:id/lot-assignments), com o horário real da troca.
const aviary = await ensure('/aviaries', (row) => row.number === aviaryNumber, {
  name: aviaryName, number: aviaryNumber, type: 'rearing', current_lot_id: lot.id,
});
const camera = await ensure(
  '/cameras',
  (row) => row.raspberry_id === raspberry.id && row.aviary_id === aviary.id && row.name === cameraName,
  { name: cameraName, raspberry_id: raspberry.id, aviary_id: aviary.id },
);

for (const [label, row] of Object.entries({ raspberry, lot, aviary, camera })) {
  console.log(`${label.padEnd(9)} id=${row.id} ${row.novo ? 'criado' : 'ja existia'}`);
}
console.log(`\nNo .env do no: RAIAR_CAMERA_ID=${camera.id}`);
