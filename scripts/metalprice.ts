/**
 * A saída do MetalPrice, lida do SQLite dele. O formato é o do código do MetalPrice: as tabelas em
 * db.py, e o preço em reais como cada coletor o devolve.
 */
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { LOJAS_PRINCIPAIS } from '../src/dominio/fonte.ts'
import { Ean } from '../src/dominio/marcas.ts'

type LojaPrincipal = (typeof LOJAS_PRINCIPAIS)[number]

/** vtex.py:122, tray.py:40 e wake.py:56. */
const CONCORRENTE: Readonly<Record<LojaPrincipal, string>> = {
  telhanorte: 'TELHA_NORTE',
  condec: 'CONDEC',
  abc: 'ABC',
}

const Pesquisa = z.object({
  id: z.number().int(),
  iniciadaEm: z.iso.datetime({ offset: true }),
  escopo: z.string().nullable(),
})

const Linha = z.object({
  concorrente: z.string(),
  ean: z.string().trim(),
  // coletores/base.py, as situações possíveis
  situacao: z.enum(['OK', 'NAO_ENCONTRADO', 'SEM_ESTOQUE', 'SEM_PRECO', 'SEM_LINK', 'ERRO']),
  preco: z.number().nullable(),
})

/** A última pesquisa CONCLUIDA, como agendamento.py:99-100 a escolhe. Abre só para leitura. */
export function lerMetalPrice(caminho: string) {
  const banco = new DatabaseSync(caminho, { readOnly: true })
  try {
    // pesquisa.py:43,99,172,179: RODANDO, INTERROMPIDA, CONCLUIDA, CANCELADA ou FALHOU
    const achada = banco
      .prepare(
        `SELECT id, iniciada_em AS iniciadaEm, escopo FROM pesquisas
         WHERE situacao = 'CONCLUIDA' ORDER BY id DESC LIMIT 1`,
      )
      .get()
    if (!achada) throw new Error('o arquivo não tem nenhuma pesquisa CONCLUIDA')
    const pesquisa = Pesquisa.parse(achada)
    const lidas = banco
      .prepare(
        `SELECT v.concorrente, p.ean, v.situacao, v.preco
         FROM precos v JOIN produtos p ON p.codprod = v.codprod
         WHERE v.pesquisa_id = ?`,
      )
      .all(pesquisa.id)
    const linhas = z.array(Linha).parse(lidas)
    const leituras = LOJAS_PRINCIPAIS.flatMap((loja) =>
      linhas
        .filter(({ concorrente }) => concorrente === CONCORRENTE[loja])
        .flatMap(({ ean, situacao, preco }) => {
          // um EAN fora do formato não casa com nenhum do catálogo novo
          const valido = Ean.safeParse(ean)
          const centavos = preco === null ? null : Math.round(preco * 100)
          return valido.success ? [{ loja, ean: valido.data, situacao, centavos }] : []
        }),
    )
    return { pesquisa, leituras }
  } finally {
    banco.close()
  }
}
