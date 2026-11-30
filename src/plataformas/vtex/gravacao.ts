import type { PedidoHttp } from '../contrato.ts'
import type { Gravador } from '../gravacao.ts'
import { precosInventados } from '../gravacao.ts'
import { ROTA_DA_BUSCA } from './busca-inteligente.ts'
import { inventarPagina } from './gravacao-da-busca.ts'
import type { Item } from './respostas.ts'
import { Busca } from './respostas.ts'

function daBusca(url: string): boolean {
  return new URL(url).pathname === ROTA_DA_BUSCA
}

function comConsulta(pedido: PedidoHttp, campos: Readonly<Record<string, number>>): PedidoHttp {
  const url = Object.entries(campos).reduce(
    (atual, [campo, valor]) => atual.replace(new RegExp(`${campo}=\\d+`), `${campo}=${valor}`),
    pedido.url,
  )
  return { ...pedido, url }
}

function ateOItem(pedido: PedidoHttp, ultimo: number): PedidoHttp {
  return { ...pedido, url: pedido.url.replace(/_to=\d+/, `_to=${ultimo}`) }
}

// só o primeiro EAN pedido é vendido por área
const EAN_POR_AREA = '2000000000011'
const PARCELAS_INVENTADAS = [1, 10].map((n) => ({ NumberOfInstallments: n, InterestRate: 0 }))

/** Só inventa o que a loja mandou: um campo que ela não publica continua fora da gravação. */
function inventarItem(
  item: Item,
  preco: (real: number) => number,
  ean: (real: string) => string,
): Item {
  const inventado = item.ean && ean(item.ean)
  const porArea = inventado === EAN_POR_AREA
  return {
    ean: inventado,
    measurementUnit: item.measurementUnit && (porArea ? 'm²' : 'un'),
    unitMultiplier: item.unitMultiplier && (porArea ? 2.5 : 1),
    sellers: item.sellers.map(({ commertialOffer }) => ({
      sellerName: 'Vendedor inventado',
      commertialOffer: {
        Price: preco(commertialOffer.Price),
        ListPrice: preco(commertialOffer.ListPrice),
        IsAvailable: commertialOffer.IsAvailable,
        Installments: commertialOffer.Installments && PARCELAS_INVENTADAS,
      },
    })),
  }
}

export const gravadorVtex: Gravador = {
  // um item só: o total (`resources` ou `recordsFiltered`) continua contando todos
  truncado: (pedido) =>
    daBusca(pedido.url) ? comConsulta(pedido, { count: 1 }) : ateOItem(pedido, 0),
  // a VTEX recusa `_to` acima de 50; na busca inteligente, página e tamanho além do teto
  erro: (pedido) =>
    daBusca(pedido.url) ? comConsulta(pedido, { count: 101, page: 51 }) : ateOItem(pedido, 100),
  inventar({ caso, corpo, url, ean }) {
    if (daBusca(url) && caso !== 'erro') return inventarPagina({ corpo, ean })
    // a recusa da VTEX é uma frase solta em JSON
    if (caso === 'erro') return JSON.stringify('texto inventado')
    const busca = Busca.parse(JSON.parse(corpo))
    const preco = precosInventados(
      busca.flatMap((produto) =>
        produto.items.flatMap((item) =>
          item.sellers.flatMap((s) => [s.commertialOffer.Price, s.commertialOffer.ListPrice]),
        ),
      ),
    )
    const inventada: Busca = busca.map((produto, indice) => ({
      link: new URL(`/produto-inventado-${indice + 1}/p`, url).href,
      items: produto.items.map((item) => inventarItem(item, preco, ean)),
    }))
    return JSON.stringify(inventada, null, 2)
  },
}
