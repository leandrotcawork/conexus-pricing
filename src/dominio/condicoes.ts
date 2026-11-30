/** Como a loja vende e em que condições, ao lado do preço de prateleira. */
import { z } from 'zod'
import type { Centavos } from './marcas.ts'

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
  | { readonly por: 'EMBALAGEM' }
  | { readonly por: 'OUTRA' }

/** Pagar de uma vez, condicionado à forma de pagamento; na mesma unidade do preço. */
export type AVista = {
  readonly preco: Centavos
  readonly meio: 'PIX' | 'A_VISTA'
  readonly origem: 'API' | 'DERIVADO_DA_LOJA'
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
