import { and, asc, count, desc, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Condicoes } from '../dominio/condicoes.ts'
import type { Fonte } from '../dominio/fonte.ts'
import { PLATAFORMAS } from '../dominio/fonte.ts'
import { Ean, FonteCodigo, FonteId, ProdutoId, RodadaId } from '../dominio/marcas.ts'
import type { Observacao } from '../dominio/observacao.ts'
import type { Aviso, Contagens } from '../dominio/rodada.ts'
import type { Banco } from './conexao.ts'
import { fonte, observacao, produto, RODADA_VIVA, rodada } from './tabelas.ts'

const LinhaDaFonte = z.object({
  id: FonteId,
  codigo: FonteCodigo,
  nome: z.string(),
  plataforma: z.enum(PLATAFORMAS),
  config: z.unknown(),
  ativa: z.boolean(),
})

export async function lerFonte(banco: Banco, codigo: FonteCodigo): Promise<Fonte | undefined> {
  const [linha] = await banco.select().from(fonte).where(eq(fonte.codigo, codigo))
  return linha && LinhaDaFonte.parse(linha)
}

type Tomada = {
  readonly tipo: 'TOMADA' | 'JA_CONCLUIDA' | 'EM_ANDAMENTO'
  readonly rodadaId: RodadaId
}

// pesquisa.py:21-47: tanto tempo sem sinal é processo morto; a rodada viva dá sinal a cada resposta
const ORFA = sql`now() - interval '15 minutes'`

type PedidoDeRodada = {
  readonly fonteId: FonteId
  readonly agendadaPara: Date
  readonly versao: string
}

const RecusaDaRodadaViva = z.object({
  cause: z.object({ code: z.literal('23505'), constraint: z.literal(RODADA_VIVA) }),
})

/** A órfã de outro horário deixa de contar como viva; a reentrega dela ainda a retoma. */
async function soltarOrfas(banco: Banco, { fonteId, agendadaPara }: PedidoDeRodada) {
  await banco
    .update(rodada)
    .set({ situacao: 'INTERROMPIDA', concluidaEm: sql`now()` })
    .where(
      and(
        eq(rodada.fonteId, fonteId),
        ne(rodada.agendadaPara, agendadaPara),
        eq(rodada.situacao, 'RODANDO'),
        lt(rodada.sinalEm, ORFA),
      ),
    )
}

/** undefined quando o horário já tem rodada que não se retoma, ou a loja tem outra viva. */
async function inserirOuRetomar(banco: Banco, pedido: PedidoDeRodada) {
  const recomeco = { situacao: 'RODANDO', sinalEm: sql`now()` } as const
  try {
    const [tomada] = await banco
      .insert(rodada)
      .values({ ...pedido, ...recomeco, iniciadaEm: sql`now()`, contagens: {}, avisos: [] })
      .onConflictDoUpdate({
        target: [rodada.fonteId, rodada.agendadaPara],
        // o início recomeça junto: a duração é a da entrega que fecha, sem a espera pela reentrega
        set: { ...recomeco, iniciadaEm: sql`now()`, concluidaEm: null, versao: pedido.versao },
        setWhere: or(
          inArray(rodada.situacao, ['FALHOU', 'INTERROMPIDA']),
          and(eq(rodada.situacao, 'RODANDO'), lt(rodada.sinalEm, ORFA)),
        ),
      })
      .returning({ id: rodada.id })
    return tomada
  } catch (erro) {
    if (RecusaDaRodadaViva.safeParse(erro).success) return undefined
    throw erro
  }
}

export async function tomarRodada(banco: Banco, pedido: PedidoDeRodada): Promise<Tomada> {
  await soltarOrfas(banco, pedido)
  const tomada = await inserirOuRetomar(banco, pedido)
  if (tomada) return { tipo: 'TOMADA', rodadaId: RodadaId.parse(tomada.id) }
  const doHorario = eq(rodada.agendadaPara, pedido.agendadaPara)
  const linhas = await banco
    .select({ id: rodada.id, situacao: rodada.situacao, doHorario: sql<boolean>`${doHorario}` })
    .from(rodada)
    .where(and(eq(rodada.fonteId, pedido.fonteId), or(doHorario, eq(rodada.situacao, 'RODANDO'))))
  const mesma = linhas.find((linha) => linha.doHorario)
  if (mesma?.situacao === 'CONCLUIDA' || mesma?.situacao === 'SUSPEITA') {
    return { tipo: 'JA_CONCLUIDA', rodadaId: RodadaId.parse(mesma.id) }
  }
  const segura = linhas.find((linha) => linha.situacao === 'RODANDO') ?? mesma
  if (!segura) throw new Error('a rodada em conflito sumiu')
  return { tipo: 'EM_ANDAMENTO', rodadaId: RodadaId.parse(segura.id) }
}

const Pendente = z.object({ id: ProdutoId, ean: Ean })
export type ProdutoPendente = z.infer<typeof Pendente>

export async function produtosPendentes(
  banco: Banco,
  rodadaId: RodadaId,
): Promise<readonly ProdutoPendente[]> {
  const linhas = await banco
    .select({ id: produto.id, ean: produto.ean })
    .from(produto)
    .leftJoin(
      observacao,
      and(eq(observacao.produtoId, produto.id), eq(observacao.rodadaId, rodadaId)),
    )
    .where(isNull(observacao.produtoId))
    .orderBy(asc(produto.id))
  return z.array(Pendente).parse(linhas)
}

export type Observado = { readonly produtoId: ProdutoId; readonly observacao: Observacao }

function colunasDasCondicoes({ venda, aVista, parcelasSemJuros }: Condicoes) {
  return {
    vendaPor: venda?.por ?? null,
    m2PorCaixa: venda?.por === 'M2' ? venda.m2PorCaixa : null,
    precoAvistaCentavos: aVista?.preco ?? null,
    avistaMeio: aVista?.meio ?? null,
    avistaOrigem: aVista?.origem ?? null,
    parcelasSemJuros,
  }
}

function colunas(observada: Observacao) {
  switch (observada.situacao) {
    case 'OK': {
      const { preco, precoLista, condicoes, ...resto } = observada
      const precos = { precoCentavos: preco, precoListaCentavos: precoLista }
      return { ...resto, ...precos, ...colunasDasCondicoes(condicoes) }
    }
    case 'SEM_ESTOQUE': {
      const { preco, condicoes, ...resto } = observada
      return { ...resto, precoCentavos: preco, ...colunasDasCondicoes(condicoes) }
    }
    case 'SEM_PRECO':
    case 'NAO_ENCONTRADO':
    case 'ERRO':
      return observada
    default:
      return observada satisfies never
  }
}

function acrescentando(avisos: readonly Aviso[]) {
  return sql`${rodada.avisos} || ${JSON.stringify(avisos)}::jsonb`
}

function acrescentandoSemRepetirNenhumOk(avisos: readonly Aviso[]) {
  const novos = sql`select jsonb_agg(a) from jsonb_array_elements(${JSON.stringify(avisos)}::jsonb) a where a->>'tipo' <> 'NENHUM_OK' or not ${rodada.avisos} @> jsonb_build_array(a)`
  return sql`${rodada.avisos} || coalesce((${novos}), '[]'::jsonb)`
}

export async function registrar(
  banco: Banco,
  lote: {
    readonly rodadaId: RodadaId
    readonly observados: readonly Observado[]
    readonly avisos: readonly Aviso[]
  },
): Promise<void> {
  const { rodadaId, observados, avisos } = lote
  await banco.transaction(async (tx) => {
    if (observados.length > 0) {
      const linhas = observados.map(({ produtoId, observacao: observada }) => ({
        rodadaId,
        produtoId,
        ...colunas(observada),
      }))
      await tx.insert(observacao).values(linhas).onConflictDoNothing()
    }
    await tx
      .update(rodada)
      .set({ sinalEm: sql`now()`, avisos: acrescentando(avisos) })
      .where(eq(rodada.id, rodadaId))
  })
}

export async function contar(banco: Banco, rodadaId: RodadaId): Promise<Contagens> {
  const linhas = await banco
    .select({ situacao: observacao.situacao, total: count() })
    .from(observacao)
    .where(eq(observacao.rodadaId, rodadaId))
    .groupBy(observacao.situacao)
  const contagens = { OK: 0, SEM_ESTOQUE: 0, SEM_PRECO: 0, NAO_ENCONTRADO: 0, ERRO: 0 }
  for (const { situacao, total } of linhas) contagens[situacao] = total
  return contagens
}

export async function okDaUltimaConcluida(
  banco: Banco,
  { fonteId, antesDe }: { readonly fonteId: FonteId; readonly antesDe: Date },
): Promise<number | null> {
  const [anterior] = await banco
    .select({ contagens: rodada.contagens })
    .from(rodada)
    .where(
      and(
        eq(rodada.fonteId, fonteId),
        eq(rodada.situacao, 'CONCLUIDA'),
        lt(rodada.agendadaPara, antesDe),
      ),
    )
    .orderBy(desc(rodada.agendadaPara))
    .limit(1)
  return anterior?.contagens.OK ?? null
}

export async function fecharRodada(
  banco: Banco,
  fecho: {
    readonly rodadaId: RodadaId
    readonly situacao: 'CONCLUIDA' | 'SUSPEITA' | 'FALHOU' | 'INTERROMPIDA'
    readonly contagens: Contagens
    readonly avisos: readonly Aviso[]
  },
): Promise<readonly Aviso[]> {
  const { rodadaId, situacao, contagens, avisos } = fecho
  const [fechada] = await banco
    .update(rodada)
    .set({
      situacao,
      contagens,
      avisos: acrescentandoSemRepetirNenhumOk(avisos),
      sinalEm: sql`now()`,
      concluidaEm: sql`now()`,
    })
    .where(and(eq(rodada.id, rodadaId), eq(rodada.situacao, 'RODANDO')))
    .returning({ avisos: rodada.avisos })
  if (!fechada) throw new Error(`a rodada ${rodadaId} já não estava rodando`)
  return fechada.avisos
}
