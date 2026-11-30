import type { Condicoes, Venda } from '../../dominio/condicoes.ts'
import { M2PorCaixa } from '../../dominio/condicoes.ts'
import type { Item, OfertaComercial } from './respostas.ts'

/** Na VTEX o `Price` de um piso já é o do m²: o multiplicador só diz o tamanho da caixa. */
function vendaDe({ measurementUnit, unitMultiplier }: Item): Venda | null {
  const unidade = measurementUnit?.trim()
  if (!unidade) return null
  if (!/^m(2|²)$/i.test(unidade)) return { por: 'OUTRA' }
  return { por: 'M2', m2PorCaixa: M2PorCaixa.safeParse(unitMultiplier).data ?? null }
}

function parcelasSemJurosDe({ Installments }: OfertaComercial): number | null {
  const semJuros = (Installments ?? []).filter(({ InterestRate }) => InterestRate === 0)
  const maior = Math.max(0, ...semJuros.map((parcela) => parcela.NumberOfInstallments))
  return maior >= 2 ? maior : null
}

export function condicoesDe(item: Item, oferta: OfertaComercial): Condicoes {
  return {
    venda: vendaDe(item),
    // a parcela Pix desta rota sai igual ao Price mesmo quando a loja dá desconto no Pix
    aVista: null,
    parcelasSemJuros: parcelasSemJurosDe(oferta),
  }
}
