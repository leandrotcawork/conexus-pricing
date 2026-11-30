import { precosInventados } from '../gravacao.ts'
import type { ItemDaBusca, OfertaDaBusca } from './respostas.ts'
import { Pagina } from './respostas.ts'

// só o primeiro EAN pedido é vendido por área
const EAN_POR_AREA = '2000000000011'
const M2_DA_CAIXA = 2.5
/** O desconto inventado do Pix e do `spotPrice`, onde a loja dá um. */
const COM_DESCONTO = 0.9

type Troca = {
  readonly preco: (real: number) => number
  readonly ean: (real: string) => string
}

function emReais(valor: number): number {
  return Math.round(valor * 100) / 100
}

function parcela(NumberOfInstallments: number, PaymentSystemName: string, Value: number) {
  return { NumberOfInstallments, InterestRate: 0, PaymentSystemName, Value }
}

/** Guarda a forma: em que base vieram as parcelas e quais saem abaixo do preço. */
function inventarOferta(
  oferta: OfertaDaBusca,
  caixa: { readonly real: number; readonly inventada: number },
  preco: Troca['preco'],
) {
  const { Price: real, spotPrice, Installments } = oferta
  const novo = preco(real)
  const aVista = (Installments ?? []).filter((p) => p.NumberOfInstallments === 1)
  const porCaixa = aVista.some((p) => Math.abs((p.Value ?? 0) - real * caixa.real) <= 0.01)
  const cheio = emReais(novo * (porCaixa ? caixa.inventada : 1))
  const prateleira = real * (porCaixa ? caixa.real : 1)
  const noPix = aVista.find((p) => p.PaymentSystemName === 'Pix')?.Value
  const pixMenor = noPix !== undefined && noPix !== null && noPix < prateleira - 0.01
  return {
    Price: novo,
    ListPrice: preco(oferta.ListPrice),
    AvailableQuantity: oferta.AvailableQuantity,
    spotPrice: spotPrice && spotPrice < real ? emReais(novo * COM_DESCONTO) : novo,
    Installments: Installments && [
      parcela(1, 'Visa', cheio),
      parcela(10, 'Visa', emReais(cheio / 10)),
      ...(noPix ? [parcela(1, 'Pix', pixMenor ? emReais(cheio * COM_DESCONTO) : cheio)] : []),
    ],
  }
}

/** Só inventa o que a loja mandou: um campo que ela não publica continua fora da gravação. */
function inventarItem(item: ItemDaBusca, troca: Troca) {
  const inventado = item.ean && troca.ean(item.ean)
  const porArea = inventado === EAN_POR_AREA
  const caixa = { real: item.unitMultiplier ?? 1, inventada: porArea ? M2_DA_CAIXA : 1 }
  return {
    ean: inventado,
    measurementUnit: item.measurementUnit && (porArea ? 'm²' : 'un'),
    unitMultiplier: item.unitMultiplier && caixa.inventada,
    sellers: item.sellers.map(({ commertialOffer }) => ({
      sellerName: 'Vendedor inventado',
      commertialOffer: inventarOferta(commertialOffer, caixa, troca.preco),
    })),
  }
}

export function inventarPagina({ corpo, ean }: { corpo: string; ean: Troca['ean'] }): string {
  const { recordsFiltered, products } = Pagina.parse(JSON.parse(corpo))
  const ofertas = products.flatMap((p) => p.items.flatMap((item) => item.sellers))
  const preco = precosInventados(
    ofertas.flatMap(({ commertialOffer: o }) => [o.Price, o.ListPrice]),
  )
  const inventados = products.map((produto, indice) => ({
    link: `/produto-inventado-${indice + 1}/p`,
    items: produto.items.map((item) => inventarItem(item, { preco, ean })),
  }))
  return JSON.stringify({ recordsFiltered, products: inventados }, null, 2)
}
