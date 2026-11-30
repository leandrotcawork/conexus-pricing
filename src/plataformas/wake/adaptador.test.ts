import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { z } from 'zod'
import { fonteDasMigracoes } from '../../../scripts/fontes.ts'
import { decidir } from '../../dominio/observacao.ts'
import type { Cadastro } from '../conformidade.ts'
import { abrirLotes, conformidade, EAN_A, EAN_B, gravacaoDe, lido } from '../conformidade.ts'
import type { RespostaHttp } from '../contrato.ts'
import { wake } from './adaptador.ts'
import { Resposta } from './respostas.ts'

const GRAVACOES = new URL('./gravacoes/', import.meta.url)
const LOJA = 'https://www.abcdaconstrucao.com.br'
const API = 'https://storefront-api.fbits.net/graphql'
const RESERVA = 'tcs_reserva_inventada_0000000000'
const CONFIG = { loja: LOJA, api: API, lote: 25, tokenReserva: RESERVA }
const home = gravacaoDe(GRAVACOES, 'preparo')
const lote = gravacaoDe(GRAVACOES, 'lote')

function comCadastro(corpo: string, { ean, reais, disponivel }: Cadastro): string {
  const resposta = Resposta.parse(JSON.parse(corpo))
  const products = resposta.data?.products
  const modelo = products?.edges.find(({ node }) => node.ean === ean)
  assert.ok(products && modelo)
  const prices = { price: reais, listPrice: reais }
  const copia = { node: { ...modelo.node, prices, attributes: null, available: disponivel } }
  const edges = [...products.edges, copia]
  return JSON.stringify({ data: { products: { ...products, edges } } })
}

const CAMPOS_INVALIDOS = [
  { lote: 26 },
  { tokenReserva: 'curto' },
  { api: 'http://exemplo.invalid' },
]

conformidade({
  adaptador: wake,
  gravacoes: GRAVACOES,
  config: CONFIG,
  camposInvalidos: CAMPOS_INVALIDOS,
  origens: [LOJA, new URL(API).origin],
  comCadastro,
})

conformidade({
  adaptador: wake,
  loja: 'balaroti',
  gravacoes: new URL('balaroti/', GRAVACOES),
  config: z.looseObject({}).parse(fonteDasMigracoes('balaroti').config),
  camposInvalidos: CAMPOS_INVALIDOS,
  origens: ['https://www.balaroti.com.br', new URL(API).origin],
  comCadastro,
})

const SEM_RESERVA = { loja: LOJA, api: API, lote: 25 }

describe('Wake: o token de vitrine', () => {
  function preparar(resposta: RespostaHttp | null, config: object = CONFIG) {
    const aberto = wake.abrir(config)
    assert.ok(aberto.tipo === 'ABERTO' && aberto.plano.tipo === 'COM_PREPARO')
    const preparado = aberto.plano.lerPreparo(resposta)
    if (preparado.tipo === 'PREPARO_FALHOU') return preparado
    const { lotes, avisos } = preparado
    return { token: lotes.pedido([EAN_A]).cabecalhos['tcs-access-token'], avisos }
  }

  for (const [nome, config] of [
    ['com', CONFIG],
    ['sem', SEM_RESERVA],
  ] as const) {
    test(`é o que a home da loja declara, ${nome} token reserva na config`, () => {
      const esperado = { token: 'tcs_inventado_00000000000000000000', avisos: [] }
      assert.deepEqual(preparar(home, config), esperado)
    })
  }

  const semToken = [
    { nome: 'a home não respondeu', resposta: null },
    { nome: 'a home respondeu com erro', resposta: { ...home, status: 503 } },
    { nome: 'a home não declara token', resposta: { ...home, corpo: '<!doctype html>' } },
  ]
  for (const { nome, resposta } of semToken) {
    test(`quando ${nome}, usa a reserva e avisa`, () => {
      assert.deepEqual(preparar(resposta), {
        token: RESERVA,
        avisos: [{ tipo: 'TOKEN_RESERVA_EM_USO' }],
      })
    })

    test(`quando ${nome} e não há reserva, o preparo falha com o motivo`, () => {
      assert.deepEqual(preparar(resposta, SEM_RESERVA), {
        tipo: 'PREPARO_FALHOU',
        motivo: 'sem token de vitrine na home da loja e sem tokenReserva na config',
      })
    })
  }
})

describe('Wake: a consulta', () => {
  const { lotes } = abrirLotes(wake, CONFIG, () => home)

  test('vai por POST com os EANs, o teto por página e a origem da loja', () => {
    const { url, metodo, cabecalhos, corpo } = lotes.pedido([EAN_A, EAN_B])
    assert.deepEqual([url, metodo], [API, 'POST'])
    assert.equal(cabecalhos.origin, LOJA)
    assert.equal(cabecalhos.referer, `${LOJA}/`)
    const enviado: { query: string; variables: unknown } = JSON.parse(corpo ?? '')
    assert.match(enviado.query, /pageInfo \{ hasNextPage \}/)
    assert.deepEqual(enviado.variables, { eans: [EAN_A, EAN_B], n: 50 })
  })

  test('a oferta leva preço, preço de lista e o endereço do produto', () => {
    assert.deepEqual(decidir(lido(lotes.ler(lote, [EAN_B])).get(EAN_B)), {
      situacao: 'OK',
      preco: 2090,
      precoLista: 3090,
      vendedor: null,
      url: `${LOJA}/produto/produto-inventado-2`,
      cadastros: 1,
      condicoes: {
        venda: { por: 'OUTRA' },
        aVista: { preco: 2090, meio: 'PIX', origem: 'API' },
        parcelasSemJuros: 10,
      },
    })
  })

  test('a consulta pede a unidade, o fator e as parcelas', () => {
    const { query }: { query: string } = JSON.parse(lotes.pedido([EAN_A]).corpo ?? '')
    for (const campo of ['multiplicationFactor', 'bestInstallment', 'installmentPlans']) {
      assert.match(query, new RegExp(campo))
    }
    assert.match(query, /attributes \{ name value \}/)
  })

  test('errors com dados junto continua INVALIDO, com o código no motivo', () => {
    const parcial = Resposta.parse(JSON.parse(lote.corpo))
    const errors = [{ extensions: { code: 'HC0051' } }]
    const corpo = JSON.stringify({ ...parcial, errors })
    assert.deepEqual(lotes.ler({ ...lote, corpo }, [EAN_A]), {
      tipo: 'INVALIDO',
      motivo: 'GraphQL com errors: HC0051',
    })
  })

  test('cadastro sem preços é SEM_PRECO', () => {
    const resposta = Resposta.parse(JSON.parse(lote.corpo))
    for (const { node } of resposta.data?.products?.edges ?? []) node.prices = null
    const corpo = JSON.stringify(resposta)
    const ofertas = lido(lotes.ler({ ...lote, corpo }, [EAN_A]))
    assert.equal(decidir(ofertas.get(EAN_A)).situacao, 'SEM_PRECO')
  })
})

type Gravado = NonNullable<NonNullable<Resposta['data']>['products']>['edges'][number]['node']

/** O cadastro por área da gravação (caixa de 2,5 m² a 10,90), com o que o teste muda nele. */
function porArea(mudar: (cadastro: Gravado, precos: NonNullable<Gravado['prices']>) => void) {
  const { lotes } = abrirLotes(wake, CONFIG, () => home)
  const resposta = Resposta.parse(JSON.parse(lote.corpo))
  const cadastro = resposta.data?.products?.edges.find(({ node }) => node.ean === EAN_A)?.node
  assert.ok(cadastro?.prices)
  mudar(cadastro, cadastro.prices)
  const corpo = JSON.stringify(resposta)
  const observacao = decidir(lido(lotes.ler({ ...lote, corpo }, [EAN_A])).get(EAN_A))
  assert.ok(observacao.situacao === 'OK')
  return observacao
}

describe('Wake: a caixa e o m²', () => {
  test('com a unidade M2, preço, lista e Pix são os do m², e a caixa vai ao lado', () => {
    const observacao = porArea((_, precos) => {
      precos.listPrice = 15.9
      precos.installmentPlans = [{ displayName: 'PIX', installments: [{ number: 1, value: 9.9 }] }]
    })
    assert.deepEqual([observacao.preco, observacao.precoLista], [436, 636])
    assert.deepEqual(observacao.condicoes, {
      venda: { por: 'M2', m2PorCaixa: 2.5 },
      aVista: { preco: 396, meio: 'PIX', origem: 'API' },
      parcelasSemJuros: 10,
    })
  })

  test('a unidade vale escrita como m²', () => {
    const observacao = porArea((cadastro) => {
      cadastro.attributes = [{ name: 'UNIDADE', value: ' m² ' }]
    })
    assert.equal(observacao.preco, 436)
  })

  const embalagens = [
    {
      nome: 'unidade M2 sem fator',
      mudar: (_: Gravado, precos: NonNullable<Gravado['prices']>) => {
        precos.multiplicationFactor = null
      },
    },
    {
      nome: 'unidade M2 com fator zero',
      mudar: (_: Gravado, precos: NonNullable<Gravado['prices']>) => {
        precos.multiplicationFactor = 0
      },
    },
    {
      nome: 'fator diferente de 1 sem a unidade',
      mudar: (cadastro: Gravado) => {
        cadastro.attributes = []
      },
    },
    {
      nome: 'fator diferente de 1 com outra unidade',
      mudar: (cadastro: Gravado) => {
        cadastro.attributes = [{ name: 'Unidade', value: 'CX' }]
      },
    },
  ]
  for (const { nome, mudar } of embalagens) {
    test(`${nome} é EMBALAGEM, com o preço da caixa sem divisão`, () => {
      const observacao = porArea(mudar)
      assert.equal(observacao.preco, 1090)
      assert.deepEqual(observacao.condicoes.venda, { por: 'EMBALAGEM' })
    })
  }

  test('outra unidade, sem fator, é OUTRA e não divide', () => {
    const observacao = porArea((cadastro, precos) => {
      cadastro.attributes = [{ name: 'Unidade', value: 'PC' }]
      precos.multiplicationFactor = 1
    })
    assert.equal(observacao.preco, 1090)
    assert.deepEqual(observacao.condicoes.venda, { por: 'OUTRA' })
  })
})

describe('Wake: o que a loja não diz', () => {
  test('sem unidade e sem fator, a loja não diz como vende', () => {
    const observacao = porArea((cadastro, precos) => {
      cadastro.attributes = null
      precos.multiplicationFactor = 1
    })
    assert.equal(observacao.condicoes.venda, null)
  })

  test('sem um plano de Pix não há à vista, mesmo com o cartão em 1x', () => {
    const observacao = porArea((_, precos) => {
      precos.installmentPlans = precos.installmentPlans?.filter(
        ({ displayName }) => !displayName.startsWith('Pix'),
      )
    })
    assert.equal(observacao.condicoes.aVista, null)
  })

  for (const melhor of [{ number: 10, fees: true }, { number: 1, fees: false }, null]) {
    test(`a melhor parcela ${JSON.stringify(melhor)} não é parcelado sem juros`, () => {
      const observacao = porArea((_, precos) => {
        precos.bestInstallment = melhor
      })
      assert.equal(observacao.condicoes.parcelasSemJuros, null)
    })
  }
})

describe('Wake: uma condição fora da forma', () => {
  const { lotes } = abrirLotes(wake, CONFIG, () => home)

  test('não derruba o lote: o preço é gravado e só a condição daquele produto fica nula', () => {
    const resposta = JSON.parse(lote.corpo)
    const quebrado = resposta.data.products.edges.find(
      ({ node }: { node: { ean: string } }) => node.ean === EAN_B,
    ).node
    quebrado.attributes = [{ name: null, value: null }, ...quebrado.attributes]
    Object.assign(quebrado.prices, {
      multiplicationFactor: 'um',
      bestInstallment: { number: null, fees: false },
      installmentPlans: [{ displayName: null, installments: null }],
    })
    const corpo = JSON.stringify(resposta)
    const ofertas = lido(lotes.ler({ ...lote, corpo }, [EAN_A, EAN_B]))
    const doQuebrado = decidir(ofertas.get(EAN_B))
    assert.ok(doQuebrado.situacao === 'OK')
    assert.equal(doQuebrado.preco, 2090)
    // a unidade legível continua valendo ao lado do atributo quebrado
    assert.deepEqual(doQuebrado.condicoes, {
      venda: { por: 'OUTRA' },
      aVista: null,
      parcelasSemJuros: null,
    })
    const inteiro = decidir(ofertas.get(EAN_A))
    assert.ok(inteiro.situacao === 'OK')
    assert.deepEqual([inteiro.preco, inteiro.condicoes.parcelasSemJuros], [436, 10])
  })
})
