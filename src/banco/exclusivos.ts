/** A medida "só esta loja acha". Só lê. */
import { and, desc, eq, inArray, notInArray } from 'drizzle-orm'
import { z } from 'zod'
import { LOJAS_PRINCIPAIS } from '../dominio/fonte.ts'
import { FonteCodigo, RodadaId } from '../dominio/marcas.ts'
import type { Banco } from './conexao.ts'
import { COM_PRECOS } from './leituras.ts'
import { fonte, observacao, rodada } from './tabelas.ts'

const LinhaDaLoja = z.object({
  loja: FonteCodigo,
  rodadaId: RodadaId.nullable(),
  agendadaPara: z.date().nullable(),
})

/** Cada loja ativa com a sua última rodada que dá preço, se houver. */
async function ultimasComPrecos(banco: Banco) {
  const ultima = banco
    .selectDistinctOn([rodada.fonteId])
    .from(rodada)
    .where(inArray(rodada.situacao, COM_PRECOS))
    .orderBy(rodada.fonteId, desc(rodada.agendadaPara))
    .as('ultima')
  const linhas = await banco
    .select({ loja: fonte.codigo, rodadaId: ultima.id, agendadaPara: ultima.agendadaPara })
    .from(fonte)
    .leftJoin(ultima, eq(ultima.fonteId, fonte.id))
    .where(eq(fonte.ativa, true))
    .orderBy(fonte.id)
  return z.array(LinhaDaLoja).parse(linhas)
}

async function contarOk(banco: Banco, rodadaId: RodadaId, principais: readonly RodadaId[]) {
  const vendidosNasPrincipais = banco
    .select({ produtoId: observacao.produtoId })
    .from(observacao)
    .where(
      and(
        inArray(observacao.rodadaId, [...principais]),
        inArray(observacao.situacao, ['OK', 'SEM_ESTOQUE']),
      ),
    )
  const daLoja = and(eq(observacao.rodadaId, rodadaId), eq(observacao.situacao, 'OK'))
  const [ok, soEla] = await Promise.all([
    banco.$count(observacao, daLoja),
    banco.$count(observacao, and(daLoja, notInArray(observacao.produtoId, vendidosNasPrincipais))),
  ])
  return { ok, soEla }
}

export async function medirExclusivos(banco: Banco) {
  const lojas = await ultimasComPrecos(banco)
  const principais = LOJAS_PRINCIPAIS.map((codigo) => {
    const lida = lojas.find(({ loja }) => loja === codigo)
    return { loja: codigo, rodadaId: lida?.rodadaId, agendadaPara: lida?.agendadaPara }
  })
  const faltam = principais.filter(({ rodadaId }) => !rodadaId).map(({ loja }) => loja)
  if (faltam.length > 0) {
    throw new Error(`sem rodada com preço em: ${faltam.join(', ')}; a conta sairia inflada`)
  }
  const dasPrincipais = principais.flatMap(({ rodadaId }) => rodadaId ?? [])
  const ehPrincipal = new Set<string>(LOJAS_PRINCIPAIS)
  const novas = await Promise.all(
    lojas
      .filter(({ loja }) => !ehPrincipal.has(loja))
      .map(async ({ loja, rodadaId, agendadaPara }) => ({
        loja,
        medida:
          rodadaId && agendadaPara
            ? { agendadaPara, ...(await contarOk(banco, rodadaId, dasPrincipais)) }
            : null,
      })),
  )
  return { principais, novas }
}
