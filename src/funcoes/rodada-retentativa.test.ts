import assert from 'node:assert/strict'
import { after, before, beforeEach, describe, test } from 'node:test'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import { abrirBancoDeRodada } from '../banco/rodadas-de-teste.ts'
import { fonte } from '../banco/tabelas.ts'
import { urlDoBancoDeTeste } from '../config.ts'
import { conectar } from './mcp-de-teste.ts'
import { montar } from './rodada-de-teste.ts'

const Saude = z.object({
  lojas: z.array(
    z.object({
      loja: z.string(),
      ultimaRodada: z
        .object({ situacao: z.string(), avisos: z.array(z.string()), concluidaEm: z.string() })
        .nullable(),
    }),
  ),
})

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

describe('uma loja com a config quebrada de propósito', () => {
  test('aparece FALHOU em saude_coleta, uma rodada só nas duas entregas', async () => {
    const quebrada = JSON.stringify({ tokenReserva: 'curto' })
    const configQuebrada = sql`${fonte.config} || ${quebrada}::jsonb`
    await banco.dono.update(fonte).set({ config: configQuebrada }).where(eq(fonte.codigo, 'abc'))
    await using montada = await montar(banco.urlDoColetor)
    assert.equal((await montada.disparar('abc')).status, 500)
    assert.equal((await montada.disparar('abc')).status, 500)
    assert.equal((await montada.disparar('telhanorte')).status, 200)

    const mcp = await conectar(banco.urlDoLeitor)
    const { lojas } = Saude.parse(await mcp.responder('saude_coleta', {}))
    const ultima = new Map(lojas.map((loja) => [loja.loja, loja.ultimaRodada]))
    assert.equal(ultima.get('abc')?.situacao, 'FALHOU')
    assert.match(ultima.get('abc')?.avisos.join('\n') ?? '', /tokenReserva/)
    assert.equal(ultima.get('telhanorte')?.situacao, 'CONCLUIDA')
    assert.equal((await banco.rodadas()).length, 2)
    assert.equal((await banco.observacoes()).length, 4)
  })
})
