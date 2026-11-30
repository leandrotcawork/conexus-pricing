import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadConfigFromFile, resolveConfig } from '@neon/config/v1'
import { gatilhosSemanais } from '../../neon.ts'
import { fontesDasMigracoes } from '../../scripts/fontes.ts'

const NEON_TS = fileURLToPath(new URL('../../neon.ts', import.meta.url))
const SEMANAL_NA_SEGUNDA = /^(\d{1,2}) (\d{1,2}) \* \* 1$/

async function gatilhosDoNeonTs() {
  const { config } = await loadConfigFromFile({ path: NEON_TS, unsetFunctionEnv: 'omit' })
  const resolvido = resolveConfig(config, { name: 'main', exists: true, isDefault: true })
  return resolvido.triggers ?? []
}

describe('a agenda declarada no neon.ts', () => {
  test('cada loja das migrações tem um gatilho semanal na rota dela', async () => {
    const gatilhos = await gatilhosDoNeonTs()
    const declarados = gatilhos.map((g) => [g.type, g.name, g.functionSlug, g.functionPath])
    const esperados = fontesDasMigracoes().map(({ codigo }) => [
      'schedule',
      `coleta-${codigo}`,
      'coleta',
      `/${codigo}`,
    ])
    assert.ok(esperados.length > 0)
    assert.deepEqual(declarados.sort(), esperados.sort())
  })

  test('nenhuma loja começa a menos de 30 minutos de outra', async () => {
    const minutos = (await gatilhosDoNeonTs()).map((gatilho) => {
      assert.ok(gatilho.type === 'schedule')
      const lido = SEMANAL_NA_SEGUNDA.exec(gatilho.cron)
      assert.ok(lido, gatilho.cron)
      return Number(lido[2]) * 60 + Number(lido[1])
    })
    const ordenados = minutos.sort((a, b) => a - b)
    for (const [indice, minuto] of ordenados.entries()) {
      assert.ok(minuto < 24 * 60, String(minuto))
      const anterior = ordenados[indice - 1]
      if (anterior !== undefined) assert.ok(minuto - anterior >= 30, ordenados.join(' '))
    }
  })
})

describe('o interruptor das lojas', () => {
  test('sem loja pausada, todos os gatilhos ficam ligados', () => {
    const gatilhos = Object.values(gatilhosSemanais([]))
    assert.equal(gatilhos.length, fontesDasMigracoes().length)
    assert.ok(gatilhos.every((gatilho) => gatilho.enabled))
  })

  test('a loja pausada continua declarada, desligada, e as outras ficam ligadas', () => {
    const gatilhos = Object.entries(gatilhosSemanais(['balaroti']))
    assert.equal(gatilhos.length, fontesDasMigracoes().length)
    const desligados = gatilhos.filter(([, gatilho]) => !gatilho.enabled).map(([nome]) => nome)
    assert.deepEqual(desligados, ['coleta-balaroti'])
  })

  test('um código que não existe é recusado, e não ignorado', () => {
    assert.throws(() => gatilhosSemanais(['lojaquenaoexiste']), /lojaquenaoexiste/)
  })
})
