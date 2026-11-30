/** O lado novo da paridade com o MetalPrice. Só lê. */
import { and, desc, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { LOJAS_PRINCIPAIS } from '../dominio/fonte.ts'
import { Ean, RodadaId } from '../dominio/marcas.ts'
import { SITUACOES_OBSERVACAO } from '../dominio/observacao.ts'
import type { Banco } from './conexao.ts'
import { COM_PRECOS } from './leituras.ts'
import { fonte, observacao, produto, rodada } from './tabelas.ts'

const RodadaDaLoja = z.object({
  id: RodadaId,
  loja: z.enum(LOJAS_PRINCIPAIS),
  agendadaPara: z.date(),
  situacao: z.enum(COM_PRECOS),
})

/** As rodadas que dão preço nas principais, da mais nova para a mais velha. */
export async function rodadasDasPrincipais(banco: Banco) {
  const linhas = await banco
    .select({
      id: rodada.id,
      loja: fonte.codigo,
      agendadaPara: rodada.agendadaPara,
      situacao: rodada.situacao,
    })
    .from(rodada)
    .innerJoin(fonte, eq(fonte.id, rodada.fonteId))
    .where(
      and(
        inArray(fonte.codigo, [...LOJAS_PRINCIPAIS]),
        inArray(rodada.situacao, COM_PRECOS),
      ),
    )
    .orderBy(desc(rodada.agendadaPara))
  return z.array(RodadaDaLoja).parse(linhas)
}

const Observada = z.object({
  ean: Ean,
  situacao: z.enum(SITUACOES_OBSERVACAO),
  centavos: z.number().int().nullable(),
})

export async function observadasPorEan(banco: Banco, rodadaId: RodadaId) {
  const linhas = await banco
    .select({
      ean: produto.ean,
      situacao: observacao.situacao,
      centavos: observacao.precoCentavos,
    })
    .from(observacao)
    .innerJoin(produto, eq(produto.id, observacao.produtoId))
    .where(eq(observacao.rodadaId, rodadaId))
  return z.array(Observada).parse(linhas)
}
