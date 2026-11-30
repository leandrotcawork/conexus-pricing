import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { abrirBancoDeRodada } from '../banco/rodadas-de-teste.ts'
import { comGravacao } from '../coleta/loja-de-teste.ts'
import { urlDoBancoDeTeste } from '../config.ts'
import { HOJE, montar } from './rodada-de-teste.ts'

const SEMANA_PASSADA = '2026-11-23T06:00:00Z'

let banco: Awaited<ReturnType<typeof abrirBancoDeRodada>>

before(async () => {
  banco = await abrirBancoDeRodada(urlDoBancoDeTeste())
})

beforeEach(async () => {
  await banco.limpar()
})

after(async () => {
  await banco.apagar()
})

async function situacaoPorAgendamento() {
  return (await banco.rodadas()).map((r) => [r.agendadaPara.toISOString(), r.situacao])
}

describe('uma rodada viva por loja', () => {
  test('a de outro horário é recusada enquanto a primeira dá sinal', async () => {
    await banco.deixarRodando({ agendadaPara: SEMANA_PASSADA, minutosSemSinal: 14 })
    await using montada = await montar(banco.urlDoColetor)
    const { status, corpo, reentregarEm } = await montada.disparar('telhanorte', HOJE)
    assert.deepEqual([status, corpo.tipo, reentregarEm], [503, 'EM_ANDAMENTO', '900'])
    assert.equal(montada.loja.pedidos.length, 0)
    assert.deepEqual(await situacaoPorAgendamento(), [['2026-11-23T06:00:00.000Z', 'RODANDO']])
  })

  test('dois horários entregues ao mesmo tempo: só um roda', async () => {
    await using montada = await montar(banco.urlDoColetor, (pedido) => ({
      ...comGravacao(pedido),
      atrasoMs: 300,
    }))
    const respostas = await Promise.all([
      montada.disparar('telhanorte', SEMANA_PASSADA),
      montada.disparar('telhanorte', HOJE),
    ])
    assert.deepEqual(respostas.map((r) => r.status).sort(), [200, 503])
    assert.equal(respostas.find((r) => r.status === 503)?.corpo.tipo, 'EM_ANDAMENTO')
    assert.equal((await banco.rodadas()).length, 1)
    assert.equal((await banco.observacoes()).length, 4)
    assert.equal(montada.loja.pedidos.length, 1)
  })

  test('a rodada viva de uma loja não segura as outras', async () => {
    await banco.deixarRodando({ agendadaPara: SEMANA_PASSADA, minutosSemSinal: 1 })
    await using montada = await montar(banco.urlDoColetor)
    const { status, corpo } = await montada.disparar('condec')
    assert.deepEqual([status, corpo.situacao], [200, 'CONCLUIDA'])
  })

  test('a órfã de outro horário não bloqueia: fecha INTERROMPIDA e a nova roda', async () => {
    await banco.deixarRodando({ agendadaPara: SEMANA_PASSADA, minutosSemSinal: 16 })
    await using montada = await montar(banco.urlDoColetor)
    const { status, corpo } = await montada.disparar('telhanorte', HOJE)
    assert.deepEqual([status, corpo.situacao], [200, 'CONCLUIDA'])
    assert.deepEqual(await situacaoPorAgendamento(), [
      ['2026-11-23T06:00:00.000Z', 'INTERROMPIDA'],
      ['2026-11-30T06:00:00.000Z', 'CONCLUIDA'],
    ])

    // a reentrega dela ainda a retoma, perguntando só o que falta
    const retomada = await montada.disparar('telhanorte', SEMANA_PASSADA)
    assert.deepEqual([retomada.status, retomada.corpo.situacao], [200, 'CONCLUIDA'])
    assert.equal((await banco.observacoes()).length, 8)
  })

  test('a reentrega de uma concluída encerra mesmo com outra viva', async () => {
    await using montada = await montar(banco.urlDoColetor)
    await montada.disparar('telhanorte', HOJE)
    await banco.deixarRodando({ agendadaPara: SEMANA_PASSADA, minutosSemSinal: 1 })
    const { status, corpo } = await montada.disparar('telhanorte', HOJE)
    assert.deepEqual([status, corpo.tipo], [200, 'JA_CONCLUIDA'])
  })

  test('a reentrega de uma que parou espera a que está viva', async () => {
    await using curta = await montar(banco.urlDoColetor, undefined, -1)
    await curta.disparar('telhanorte', HOJE)
    await banco.deixarRodando({ agendadaPara: SEMANA_PASSADA, minutosSemSinal: 1 })
    await using montada = await montar(banco.urlDoColetor)
    const { status, corpo } = await montada.disparar('telhanorte', HOJE)
    assert.deepEqual([status, corpo.tipo], [503, 'EM_ANDAMENTO'])
    assert.equal(montada.loja.pedidos.length, 0)
    assert.deepEqual(await situacaoPorAgendamento(), [
      ['2026-11-23T06:00:00.000Z', 'RODANDO'],
      ['2026-11-30T06:00:00.000Z', 'INTERROMPIDA'],
    ])
  })
})
