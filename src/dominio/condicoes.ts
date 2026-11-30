/** Como a loja vende e em que condições, ao lado do preço de prateleira. */
import { z } from 'zod'
import type { Centavos } from './marcas.ts'

/** As uniões em valor, para os enums do banco e do contrato. */
export const VENDAS_POR = ['M2', 'EMBALAGEM', 'OUTRA'] as const
export const MEIOS_A_VISTA = ['PIX', 'A_VISTA'] as const
export const ORIGENS_A_VISTA = ['API', 'DERIVADO_DA_LOJA'] as const

export type VendaPor = (typeof VENDAS_POR)[number]

/** As casas da coluna `m2_por_caixa`. */
const ESCALA_DO_M2 = 10_000

/** m² de uma caixa; nasce só por parse (code C23). */
export const M2PorCaixa = z
  .number()
  .max(100)
  .transform((m2) => Math.round(m2 * ESCALA_DO_M2) / ESCALA_DO_M2)
  // depois do arredondamento: um valor ínfimo viraria zero
  .pipe(z.number().positive())
  .brand<'M2PorCaixa'>()
export type M2PorCaixa = z.infer<typeof M2PorCaixa>

/**
 * M2: preço e preço de lista já são por m². EMBALAGEM: preço de uma embalagem cuja medida não se
 * sabe, fora dos índices. OUTRA: unidade publicada que não é área.
 */
export type Venda =
  | { readonly por: 'M2'; readonly m2PorCaixa: M2PorCaixa | null }
  | { readonly por: Exclude<VendaPor, 'M2'> }

/** Pagar de uma vez, condicionado à forma de pagamento; na mesma unidade do preço. */
export type AVista = {
  readonly preco: Centavos
  readonly meio: (typeof MEIOS_A_VISTA)[number]
  readonly origem: (typeof ORIGENS_A_VISTA)[number]
}

export type Condicoes = {
  /** null: a loja não diz. */
  readonly venda: Venda | null
  /** null: não publicado ou não lido (code C22). */
  readonly aVista: AVista | null
  /** 2 ou mais; cada parcela é o preço ÷ parcelas. */
  readonly parcelasSemJuros: number | null
}

export const SEM_CONDICOES: Condicoes = { venda: null, aVista: null, parcelasSemJuros: null }
