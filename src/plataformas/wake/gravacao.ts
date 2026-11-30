import { z } from 'zod'
import type { PedidoHttp } from '../contrato.ts'
import type { Gravador } from '../gravacao.ts'
import { precosInventados } from '../gravacao.ts'
import { TOKEN_NO_HTML } from './adaptador.ts'
import type { Cadastro } from './respostas.ts'
import { Resposta } from './respostas.ts'

const TOKEN_INVENTADO = 'tcs_inventado_00000000000000000000'
const Consulta = z.object({ query: z.string(), variables: z.object({ eans: z.array(z.string()) }) })

function porPagina(pedido: PedidoHttp, n: number): PedidoHttp {
  const { query, variables } = Consulta.parse(JSON.parse(pedido.corpo ?? ''))
  return { ...pedido, corpo: JSON.stringify({ query, variables: { ...variables, n } }) }
}

function inventarHome(html: string): string {
  const [trecho, token] = TOKEN_NO_HTML.exec(html) ?? []
  if (!trecho || !token) return '<!doctype html>\n<title>sem token</title>'
  const declarado = trecho.replace(token, TOKEN_INVENTADO)
  return `<!doctype html>\n<script>const clientConfig={${declarado}}</script>`
}

const EAN_POR_AREA = '2000000000011'
const FATOR_INVENTADO = 2.5
const PARCELAS_INVENTADAS = 10

type Precos = NonNullable<Cadastro['prices']>

function planosInventados(price: number): Precos['installmentPlans'] {
  const parcelado = { number: PARCELAS_INVENTADAS, value: price / PARCELAS_INVENTADAS }
  return [
    { displayName: 'Pix inventado', installments: [{ number: 1, value: price }] },
    { displayName: 'Cartão inventado', installments: [{ number: 1, value: price }, parcelado] },
  ]
}

/** Só inventa o que a loja mandou: um campo que ela não publica continua fora da gravação. */
function inventarPrecos(real: Precos, preco: (real: number) => number, porArea: boolean): Precos {
  const price = preco(real.price)
  return {
    price,
    listPrice: preco(real.listPrice),
    multiplicationFactor: real.multiplicationFactor && (porArea ? FATOR_INVENTADO : 1),
    bestInstallment: real.bestInstallment && {
      number: PARCELAS_INVENTADAS,
      fees: real.bestInstallment.fees,
    },
    installmentPlans: real.installmentPlans && planosInventados(price),
  }
}

function inventarProdutos(resposta: Resposta, ean: (real: string) => string): Resposta {
  const products = resposta.data?.products
  if (!products) {
    const errors = resposta.errors?.map((erro) => ({ ...erro, message: 'texto inventado' }))
    return { errors, data: { products: null } }
  }
  const preco = precosInventados(
    products.edges.flatMap(({ node }) =>
      node.prices ? [node.prices.price, node.prices.listPrice] : [],
    ),
  )
  const edges = products.edges.map(({ node }, indice) => {
    const alias = `produto-inventado-${indice + 1}`
    const eanGravado = node.ean && ean(node.ean)
    // só o primeiro EAN pedido é vendido por área
    const porArea = eanGravado === EAN_POR_AREA
    const prices = node.prices && inventarPrecos(node.prices, preco, porArea)
    const unidade = { name: 'Unidade', value: porArea ? 'M2' : 'PC' }
    return {
      node: {
        ean: eanGravado,
        alias,
        aliasComplete: `produto/${alias}`,
        available: node.available,
        prices,
        attributes: node.attributes && [unidade],
      },
    }
  })
  return { data: { products: { pageInfo: products.pageInfo, edges } } }
}

export const gravadorWake: Gravador = {
  truncado: (pedido) => porPagina(pedido, 1),
  // acima de 50 itens por página a API responde 200 com errors
  erro: (pedido) => porPagina(pedido, 500),
  inventar({ caso, corpo, ean }) {
    if (caso === 'preparo') return inventarHome(corpo)
    const resposta = Resposta.parse(JSON.parse(corpo))
    return JSON.stringify(inventarProdutos(resposta, ean), null, 2)
  },
}
