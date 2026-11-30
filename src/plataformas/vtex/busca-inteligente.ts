/** A rota que traz o Pix com desconto; a do catálogo publica a parcela Pix igual ao `Price`. */
import type { Ean } from '../../dominio/marcas.ts'
import { centavosDeReais } from '../../dominio/marcas.ts'
import type { LeituraLote, Lotes, PedidoHttp, RespostaHttp } from '../contrato.ts'
import { invalido, lerCorpo, porEan } from '../leitura.ts'
import { condicoesDaBusca } from './condicoes.ts'
import type { Pagina } from './respostas.ts'
import { Pagina as Forma } from './respostas.ts'

export const ROTA_DA_BUSCA = '/api/io/_v/api/intelligent-search/product_search/'

function pedido(origem: string, eans: readonly Ean[], porPagina: number): PedidoHttp {
  // `;` entre os EANs vale como OU
  const consulta = `query=sku.ean:${eans.join(';')}&count=${porPagina}&page=1`
  return {
    url: new URL(`${ROTA_DA_BUSCA}?${consulta}`, origem).href,
    metodo: 'GET',
    cabecalhos: { accept: 'application/json' },
    corpo: null,
  }
}

function ofertasPublicadas(origem: string, { products }: Pagina) {
  return products.flatMap((produto) =>
    produto.items.flatMap((item) =>
      item.sellers.map(({ sellerName, commertialOffer }) => ({
        ean: item.ean,
        oferta: {
          preco: centavosDeReais(commertialOffer.Price),
          precoLista: centavosDeReais(commertialOffer.ListPrice),
          // esta rota não manda `IsAvailable`
          disponivel: commertialOffer.AvailableQuantity > 0,
          vendedor: sellerName,
          url: new URL(produto.link, origem).href,
          condicoes: condicoesDaBusca(item, commertialOffer),
        },
      })),
    ),
  )
}

function ler(origem: string, resposta: RespostaHttp, eans: readonly Ean[]): LeituraLote {
  const pagina = lerCorpo(resposta, Forma)
  if (pagina.tipo === 'INVALIDO') return pagina
  const { recordsFiltered: total, products } = pagina.dados
  if (total > products.length) return invalido(`resposta cortada: ${products.length} de ${total}`)
  return porEan(ofertasPublicadas(origem, pagina.dados), eans)
}

export function lotesDaBusca(config: {
  readonly origem: string
  readonly lote: number
  readonly porPagina: number
}): Lotes {
  const { origem, lote, porPagina } = config
  return {
    maximo: lote,
    pedido: (eans) => pedido(origem, eans, porPagina),
    ler: (resposta, eans) => ler(origem, resposta, eans),
  }
}
