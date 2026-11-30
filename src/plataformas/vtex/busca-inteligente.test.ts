import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decidir } from '../../dominio/observacao.ts'
import type { Cadastro } from '../conformidade.ts'
import { abrirLotes, conformidade, EAN_A, EAN_B, gravacaoDe, lido } from '../conformidade.ts'
import { vtex } from './adaptador.ts'
import { Pagina } from './respostas.ts'

const ORIGEM = 'https://www.telhanorte.com.br'
const CONFIG = { origem: ORIGEM, lote: 50 }
const CAMPOS_INVALIDOS = [{ lote: 51 }, { lote: 0 }, { origem: 'http://www.telhanorte.com.br' }]

const GRAVACOES_DA_BUSCA = new URL('./gravacoes/busca-inteligente/', import.meta.url)
const CONFIG_DA_BUSCA = { ...CONFIG, rota: 'BUSCA_INTELIGENTE' }

function comCadastroNaBusca(corpo: string, { ean, reais, disponivel }: Cadastro): string {
  const pagina = Pagina.parse(JSON.parse(corpo))
  const modelo = pagina.products.find((produto) => produto.items.some((item) => item.ean === ean))
  const copia = structuredClone(modelo)
  const oferta = copia?.items[0]?.sellers[0]?.commertialOffer
  assert.ok(copia && oferta)
  const AvailableQuantity = disponivel ? 10 : 0
  Object.assign(oferta, { Price: reais, ListPrice: reais, spotPrice: reais, AvailableQuantity })
  const products = [...pagina.products, copia]
  return JSON.stringify({ recordsFiltered: pagina.recordsFiltered + 1, products })
}

conformidade({
  adaptador: vtex,
  loja: 'busca inteligente',
  gravacoes: GRAVACOES_DA_BUSCA,
  config: CONFIG_DA_BUSCA,
  camposInvalidos: [...CAMPOS_INVALIDOS, { rota: 'OUTRA' }],
  origens: [ORIGEM],
  comCadastro: comCadastroNaBusca,
})

const { lotes } = abrirLotes(vtex, CONFIG_DA_BUSCA, () => assert.fail('a VTEX não tem preparo'))
const lote = gravacaoDe(GRAVACOES_DA_BUSCA, 'lote')

/** O piso da gravação: 10,90 o m², caixa de 2,5 m² a 27,25 e a 24,53 no Pix. */
function piso(mudar: { readonly item?: object; readonly oferta?: object } = {}) {
  const corpo = JSON.parse(lote.corpo)
  const item = corpo.products[0].items[0]
  Object.assign(item, mudar.item)
  Object.assign(item.sellers[0].commertialOffer, mudar.oferta)
  const resposta = { ...lote, corpo: JSON.stringify(corpo) }
  const ofertas = lido(lotes.ler(resposta, [EAN_A, EAN_B]))
  const [dele, vizinho] = [decidir(ofertas.get(EAN_A)), decidir(ofertas.get(EAN_B))]
  assert.ok(vizinho.situacao === 'OK')
  assert.equal(vizinho.preco, 2090)
  assert.ok(dele.situacao === 'OK' || dele.situacao === 'SEM_ESTOQUE')
  return dele
}

function emUmaVez(...formas: readonly (readonly [string, number])[]) {
  return formas.map(([PaymentSystemName, Value]) => ({
    NumberOfInstallments: 1,
    InterestRate: 0,
    PaymentSystemName,
    Value,
  }))
}

function aVista(Installments: object[], mudar: { item?: object; oferta?: object } = {}) {
  return piso({ ...mudar, oferta: { Installments, ...mudar.oferta } }).condicoes.aVista
}

const PIX = { meio: 'PIX', origem: 'API' } as const

describe('VTEX: a busca inteligente', () => {
  test('o pedido junta os EANs na busca por EAN do SKU', () => {
    assert.equal(
      lotes.pedido([EAN_A, EAN_B]).url,
      `${ORIGEM}/api/io/_v/api/intelligent-search/product_search/` +
        `?query=sku.ean:${EAN_A};${EAN_B}&count=50&page=1`,
    )
  })

  test('a oferta leva o preço do m², o endereço inteiro e o Pix da caixa por m²', () => {
    assert.deepEqual(piso(), {
      situacao: 'OK',
      preco: 1090,
      precoLista: 1090,
      vendedor: 'Vendedor inventado',
      url: `${ORIGEM}/produto-inventado-1/p`,
      cadastros: 1,
      condicoes: {
        venda: { por: 'M2', m2PorCaixa: 2.5 },
        aVista: { preco: 981, ...PIX },
        parcelasSemJuros: 10,
      },
    })
  })

  test('Pix igual às outras formas em 1x não é à vista', () => {
    const doVizinho = decidir(lido(lotes.ler(lote, [EAN_B])).get(EAN_B))
    assert.ok(doVizinho.situacao === 'OK')
    assert.equal(doVizinho.condicoes.aVista, null)
  })
})

describe('VTEX: o Pix publicado em 1x', () => {
  test('as parcelas por m² não se dividem pela caixa', () => {
    assert.deepEqual(aVista(emUmaVez(['Visa', 10.9], ['Pix', 8.9])), { preco: 890, ...PIX })
  })

  test('a caixa que perdeu a fração de centavo ainda diz a base', () => {
    assert.deepEqual(aVista(emUmaVez(['Visa', 27.24], ['Pix', 20])), { preco: 800, ...PIX })
  })

  test('dividir a caixa não inventa desconto de um centavo', () => {
    // 10,01 × 0,3 = 3,003: a caixa sai a 3,00, e 3,00 ÷ 0,3 daria 10,00
    const parcelas = emUmaVez(['Visa', 3], ['Pix', 3])
    const oferta = { Price: 10.01, spotPrice: 10.01 }
    assert.equal(aVista(parcelas, { item: { unitMultiplier: 0.3 }, oferta }), null)
  })

  test('um Pix igual ao preço não é à vista, mesmo com a outra forma um centavo acima', () => {
    assert.equal(aVista(emUmaVez(['Visa', 10.91], ['Pix', 10.9])), null)
  })

  test('sem outra forma em 1x que diga a base, o Pix não se usa', () => {
    assert.equal(aVista(emUmaVez(['Pix', 9])), null)
    assert.equal(aVista(emUmaVez(['Visa', 99], ['Pix', 9])), null)
  })

  test('só a forma chamada Pix é o Pix', () => {
    assert.equal(aVista(emUmaVez(['Visa', 27.25], ['Outro Pix Mensal', 20])), null)
    const parcelado = [{ ...emUmaVez(['Pix', 20])[0], NumberOfInstallments: 2 }]
    assert.equal(aVista([...emUmaVez(['Visa', 27.25]), ...parcelado]), null)
  })
})

describe('VTEX: o que a busca inteligente diz além do Pix', () => {
  test('sem Pix menor, o spotPrice abaixo do preço é o segundo recurso', () => {
    const oferta = { spotPrice: 9.5 }
    const doSpot = { preco: 950, meio: 'A_VISTA', origem: 'API' }
    assert.deepEqual(aVista(emUmaVez(['Visa', 27.25], ['Pix', 27.25]), { oferta }), doSpot)
    assert.deepEqual(aVista([], { oferta }), doSpot)
    const comPix = aVista(emUmaVez(['Visa', 27.25], ['Pix', 24.53]), { oferta })
    assert.deepEqual(comPix, { preco: 981, ...PIX })
  })

  test('sem quantidade disponível é SEM_ESTOQUE', () => {
    assert.equal(piso({ oferta: { AvailableQuantity: 0 } }).situacao, 'SEM_ESTOQUE')
    assert.equal(piso({ oferta: { AvailableQuantity: 1 } }).situacao, 'OK')
  })

  const QUEBRADAS = {
    'a lista de parcelas': { Installments: 'indisponível' },
    'o valor e o nome das parcelas': {
      Installments: [
        { NumberOfInstallments: 1, InterestRate: 0, PaymentSystemName: 7, Value: 'x' },
      ],
    },
    'o spotPrice': { spotPrice: '9,50', Installments: [] },
  }

  for (const [caso, oferta] of Object.entries(QUEBRADAS)) {
    test(`${caso} fora da forma não derruba o lote: o preço fica e o à vista sai nulo`, () => {
      const observacao = piso({ oferta })
      assert.equal(observacao.preco, 1090)
      assert.equal(observacao.condicoes.aVista, null)
    })
  }

  test('um valor e um nome quebrados não levam junto o resto das parcelas', () => {
    const semJuros = { NumberOfInstallments: 10, InterestRate: 0 }
    const Installments = [
      { ...semJuros, PaymentSystemName: 7, Value: 'x' },
      ...emUmaVez(['Visa', 27.25], ['Pix', 24.53]),
    ]
    const { condicoes } = piso({ oferta: { Installments } })
    assert.equal(condicoes.parcelasSemJuros, 10)
    assert.deepEqual(condicoes.aVista, { preco: 981, ...PIX })
  })

  for (const campos of [{ recordsFiltered: undefined }, { recordsFiltered: '2' }]) {
    test(`sem um total legível (${JSON.stringify(campos)}) a página é INVALIDO`, () => {
      const corpo = JSON.stringify({ ...JSON.parse(lote.corpo), ...campos })
      assert.equal(lotes.ler({ ...lote, corpo }, [EAN_A]).tipo, 'INVALIDO')
    })
  }
})
