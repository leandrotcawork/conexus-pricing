import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { z } from 'zod'
import { abrirTrocaDeUnidade } from '../banco/panorama-de-teste.ts'
import { urlDoBancoDeTeste } from '../config.ts'
import { conectar } from '../funcoes/mcp-de-teste.ts'

const Tendencia = z.object({ variacaoPct: z.number(), inclinacaoPctSemana: z.number() }).nullable()

const Panorama = z.looseObject({
  historico: z.string().nullable(),
  total: z.looseObject({ tendencia: Tendencia }),
  linhas: z.array(z.looseObject({ chave: z.string(), tendencia: Tendencia })),
})

describe('a tendência quando a loja troca a unidade', () => {
  test('sai nula, com o motivo, em vez de comparar conjuntos diferentes de lojas', async () => {
    const troca = await abrirTrocaDeUnidade(urlDoBancoDeTeste())
    const cliente = await conectar(troca.urlDoLeitor)
    try {
      const { total, linhas, historico } = Panorama.parse(
        await cliente.responder('panorama_precos', {
          escopo: { catalogo: true },
          agruparPor: 'loja',
        }),
      )
      // só com a Condec nas semanas antigas, o índice iria de 66,7 a 83,3 sem preço nenhum mudar
      assert.equal(total.tendencia, null)
      assert.match(historico ?? '', /mudou a unidade de venda/)
      const porLoja = linhas.map(({ chave, tendencia }) => [chave, tendencia])
      assert.deepEqual(porLoja.toSorted(), [
        ['abc', null],
        ['condec', { variacaoPct: 0, inclinacaoPctSemana: 0 }],
        ['telhanorte', null],
      ])
    } finally {
      await cliente.cliente.close()
      await troca.apagar()
    }
  })
})
