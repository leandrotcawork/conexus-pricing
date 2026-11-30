import type { AVista, Condicoes, Venda } from '../../dominio/condicoes.ts'
import { M2PorCaixa } from '../../dominio/condicoes.ts'
import { centavosDeReais } from '../../dominio/marcas.ts'
import type { Item, ItemDaBusca, OfertaComercial, OfertaDaBusca } from './respostas.ts'

/** Na VTEX o `Price` de um piso já é o do m²: o multiplicador só diz o tamanho da caixa. */
function vendaDe({
  measurementUnit,
  unitMultiplier,
}: Pick<Item, 'measurementUnit' | 'unitMultiplier'>): Venda | null {
  const unidade = measurementUnit?.trim()
  if (!unidade) return null
  if (!/^m(2|²)$/i.test(unidade)) return { por: 'OUTRA' }
  return { por: 'M2', m2PorCaixa: M2PorCaixa.safeParse(unitMultiplier).data ?? null }
}

function parcelasSemJurosDe({
  Installments,
}: Pick<OfertaComercial, 'Installments'>): number | null {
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

/** A VTEX corta a fração de centavo no valor de uma caixa. */
const FOLGA_EM_CENTAVOS = 1

function repeteOValor(reais: number, prateleira: number): boolean {
  return Math.abs(Math.round(reais * 100) - Math.round(prateleira * 100)) <= FOLGA_EM_CENTAVOS
}

type EmUmaVez = { readonly pix: boolean; readonly reais: number }

function emUmaVez({ Installments }: OfertaDaBusca): readonly EmUmaVez[] {
  return (Installments ?? []).flatMap(({ NumberOfInstallments, PaymentSystemName, Value }) => {
    const nome = PaymentSystemName?.trim()
    if (NumberOfInstallments !== 1 || !nome || !Value || Value <= 0) return []
    return [{ pix: /^pix$/i.test(nome), reais: Value }]
  })
}

/**
 * O Pix que a loja publica em 1x. As parcelas de um piso podem vir por caixa: as outras formas em
 * 1x dizem em que base vieram, pela que repete o `Price` ou o `Price` vezes o multiplicador. Sem
 * nenhuma que repita, a base é desconhecida e o valor não se usa.
 */
function pixPublicado(item: ItemDaBusca, oferta: OfertaDaBusca): AVista | null {
  const formas = emUmaVez(oferta)
  const noPix = Math.min(...formas.filter(({ pix }) => pix).map(({ reais }) => reais))
  const caixa = item.unitMultiplier && item.unitMultiplier > 0 ? item.unitMultiplier : 1
  for (const unidades of [1, caixa]) {
    const prateleira = oferta.Price * unidades
    const repete = formas.find(({ pix, reais }) => !pix && repeteOValor(reais, prateleira))
    if (!repete) continue
    // o desconto se vê na base publicada: dividir a caixa não pode criar um
    const preco = noPix < repete.reais ? centavosDeReais(noPix / unidades) : null
    return preco === null ? null : { preco, meio: 'PIX', origem: 'API' }
  }
  return null
}

function aVistaDaBusca(item: ItemDaBusca, oferta: OfertaDaBusca): AVista | null {
  const cheio = centavosDeReais(oferta.Price)
  if (cheio === null) return null
  const spot = centavosDeReais(oferta.spotPrice ?? 0)
  // o Pix primeiro: num piso o `spotPrice` repete o `Price` mesmo com desconto no Pix
  const doPix = pixPublicado(item, oferta)
  if (doPix && doPix.preco < cheio) return doPix
  return spot !== null && spot < cheio ? { preco: spot, meio: 'A_VISTA', origem: 'API' } : null
}

export function condicoesDaBusca(item: ItemDaBusca, oferta: OfertaDaBusca): Condicoes {
  return {
    venda: vendaDe(item),
    aVista: aVistaDaBusca(item, oferta),
    parcelasSemJuros: parcelasSemJurosDe(oferta),
  }
}
