import { z } from 'zod'
import type { Ean } from '../../dominio/marcas.ts'
import { centavosDeReais } from '../../dominio/marcas.ts'
import type { LeituraLote, Lotes, PedidoHttp, RespostaHttp } from '../contrato.ts'
import { criarAdaptador, invalido, lerCorpo, porEan, UrlHttps } from '../leitura.ts'
import { condicoesDe } from './condicoes.ts'
import { aVistaDe, descontoConferido } from './pix.ts'
import { Busca } from './respostas.ts'

const ROTA = '/web_api/products'
/** O teto da Tray conta cadastros, não EANs, e um EAN duplicado ocupa duas vagas (tray.py:32-36). */
const CADASTROS_POR_RESPOSTA = 50
const EANS_POR_LOTE_NO_MAXIMO = 25

function pedido(origem: string, eans: readonly Ean[]): PedidoHttp {
  const consulta = `ean=${eans.join(',')}&limit=${CADASTROS_POR_RESPOSTA}`
  return {
    url: new URL(`${ROTA}?${consulta}`, origem).href,
    metodo: 'GET',
    cabecalhos: { accept: 'application/json' },
    corpo: null,
  }
}

function ofertasPublicadas(busca: Busca, desconto: number | null) {
  // todos os cadastros do EAN entram: o primeiro pode ser um cadastro morto (tray.py:3-13)
  return busca.Products.map(({ Product: cadastro }) => {
    const { price: cheio, promotional_price: promocional } = cadastro
    // com promoção, é ela o preço cobrado (tray.py:106-108)
    const preco = centavosDeReais(promocional > 0 ? promocional : cheio)
    return {
      ean: cadastro.ean,
      oferta: {
        preco,
        precoLista: centavosDeReais(cheio),
        disponivel: cadastro.available === '1',
        vendedor: null,
        url: cadastro.url.https,
        condicoes: condicoesDe(cadastro, aVistaDe(preco, desconto)),
      },
    }
  })
}

function ler(resposta: RespostaHttp, eans: readonly Ean[], desconto: number | null): LeituraLote {
  const busca = lerCorpo(resposta, Busca)
  if (busca.tipo === 'INVALIDO') return busca
  const { paging, Products } = busca.dados
  // a Tray corta a resposta sem avisar; o corte já virou "não existe" (tray.py:57-62)
  if (paging.total > Products.length) {
    return invalido(`resposta cortada: ${Products.length} de ${paging.total}`)
  }
  return porEan(ofertasPublicadas(busca.dados, desconto), eans)
}

const Config = z
  .object({
    origem: UrlHttps,
    lote: z.number().int().min(1).max(EANS_POR_LOTE_NO_MAXIMO),
    /** A página de um produto, de onde sai o desconto no Pix de cada rodada. */
    paginaPix: UrlHttps.optional(),
  })
  .refine(
    ({ origem, paginaPix }) =>
      paginaPix === undefined || new URL(paginaPix).origin === new URL(origem).origin,
    { path: ['paginaPix'] },
  )

function lotesCom(config: z.infer<typeof Config>, desconto: number | null): Lotes {
  return {
    maximo: config.lote,
    pedido: (eans) => pedido(config.origem, eans),
    ler: (resposta, eans) => ler(resposta, eans, desconto),
  }
}

export const tray = criarAdaptador({
  plataforma: 'tray',
  config: Config,
  planejar(config) {
    const { paginaPix } = config
    if (paginaPix === undefined) return { tipo: 'DIRETO', lotes: lotesCom(config, null) }
    return {
      tipo: 'COM_PREPARO',
      preparo: { url: paginaPix, metodo: 'GET', cabecalhos: { accept: 'text/html' }, corpo: null },
      lerPreparo(resposta) {
        const desconto = descontoConferido(resposta)
        const avisos = desconto === null ? [{ tipo: 'PIX_SEM_REFERENCIA' } as const] : []
        // sem a referência a rodada segue: só o Pix fica de fora
        return { tipo: 'PREPARADO', lotes: lotesCom(config, desconto), avisos }
      },
    }
  },
})
