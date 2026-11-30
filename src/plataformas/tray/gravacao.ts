import { z } from 'zod'
import type { Gravador } from '../gravacao.ts'
import { precosInventados } from '../gravacao.ts'
import { marcasDaPagina } from './pix.ts'
import { Busca } from './respostas.ts'

const Recusa = z.object({ code: z.number() })
/** Não existe produto de id 0: a web_api recusa com 400. */
const ROTA_RECUSADA = '/web_api/products/0'

const FORMAS_INVENTADAS = [{ plots: '12', tax: '0.00' }]

function inventarBusca(busca: Busca, url: string, ean: (real: string) => string) {
  const preco = precosInventados(
    busca.Products.flatMap(({ Product: p }) => [p.price, p.promotional_price]),
  )
  return {
    paging: busca.paging,
    Products: busca.Products.map(({ Product: cadastro }, indice) => ({
      Product: {
        ean: cadastro.ean && ean(cadastro.ean),
        price: preco(cadastro.price).toFixed(2),
        promotional_price: preco(cadastro.promotional_price).toFixed(2),
        available: cadastro.available,
        url: { https: new URL(`/produto-inventado-${indice + 1}`, url).href },
        // só inventa o que a loja mandou
        payment_option_details: cadastro.payment_option_details && FORMAS_INVENTADAS,
      },
    })),
  }
}

/** Só as três marcas que o adaptador lê, com outro desconto e outros preços. */
const PAGINA_INVENTADA = `<div class="price" id="display-novopreco" data-descontopix="5%">
<strong class="current-price" id="price_pix" data-naopromo="nao">
    R$ 1.172,78
</strong></div>
<script>dataLayer = [{"priceSell":"1234.50"}]</script>`

export const gravadorTray: Gravador = {
  truncado: (pedido) => ({ ...pedido, url: pedido.url.replace(/limit=\d+/, 'limit=1') }),
  erro: (pedido) => ({ ...pedido, url: new URL(ROTA_RECUSADA, pedido.url).href }),
  inventar({ caso, corpo, url, ean }) {
    if (caso === 'preparo') {
      if (!marcasDaPagina(corpo)) throw new Error('a página não traz as três marcas do Pix')
      return PAGINA_INVENTADA
    }
    if (caso === 'erro') {
      const { code } = Recusa.parse(JSON.parse(corpo))
      const texto = 'texto inventado'
      return JSON.stringify({ code, url: ROTA_RECUSADA, name: texto, causes: [texto] }, null, 2)
    }
    const busca = Busca.parse(JSON.parse(corpo))
    return JSON.stringify(inventarBusca(busca, url, ean), null, 2)
  },
}
