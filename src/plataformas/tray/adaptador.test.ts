import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decidir } from '../../dominio/observacao.ts'
import type { Cadastro } from '../conformidade.ts'
import { abrirLotes, conformidade, EAN_A, EAN_B, gravacaoDe, lido } from '../conformidade.ts'
import { tray } from './adaptador.ts'

const GRAVACOES = new URL('./gravacoes/', import.meta.url)
const ORIGEM = 'https://www.condec.com.br'
const CONFIG = { origem: ORIGEM, lote: 25 }

type Corpo = {
  paging: object
  Products: { Product: Record<string, unknown> }[]
}

function lerCorpoGravado(corpo: string): Corpo {
  const lidoDoTexto: Corpo = JSON.parse(corpo)
  return lidoDoTexto
}

function comCadastro(corpo: string, { ean, reais, disponivel }: Cadastro): string {
  const busca = lerCorpoGravado(corpo)
  const modelo = busca.Products.find((entrada) => entrada.Product.ean === ean)
  assert.ok(modelo)
  const copia = structuredClone(modelo)
  Object.assign(copia.Product, {
    price: reais.toFixed(2),
    promotional_price: '0.00',
    available: disponivel ? '1' : '0',
  })
  return JSON.stringify({ ...busca, Products: [...busca.Products, copia] })
}

conformidade({
  adaptador: tray,
  gravacoes: GRAVACOES,
  config: CONFIG,
  camposInvalidos: [{ lote: 26 }, { lote: 1.5 }, { origem: 'http://www.condec.com.br' }],
  origens: [ORIGEM],
  comCadastro,
})

describe('Tray', () => {
  const { lotes } = abrirLotes(tray, CONFIG, () => assert.fail('a Tray não tem preparo'))
  const lote = gravacaoDe(GRAVACOES, 'lote')

  function comPrimeiroCadastro(campos: object) {
    const busca = lerCorpoGravado(lote.corpo)
    const [primeiro] = busca.Products
    assert.ok(primeiro)
    Object.assign(primeiro.Product, campos)
    const corpo = JSON.stringify({ paging: { total: 1 }, Products: [primeiro] })
    return lotes.ler({ ...lote, corpo }, [EAN_A, EAN_B])
  }

  test('o pedido junta os EANs e pede o teto de cadastros', () => {
    assert.equal(
      lotes.pedido([EAN_A, EAN_B]).url,
      `${ORIGEM}/web_api/products?ean=${EAN_A},${EAN_B}&limit=50`,
    )
  })

  test('o cadastro morto não vence o ativo, e o preço é o da promoção', () => {
    const ofertas = lido(lotes.ler(lote, [EAN_A, EAN_B]))
    assert.deepEqual(decidir(ofertas.get(EAN_A)), {
      situacao: 'OK',
      preco: 5090,
      precoLista: 6090,
      vendedor: null,
      url: `${ORIGEM}/produto-inventado-2`,
      cadastros: 2,
      condicoes: { venda: null, aVista: null, parcelasSemJuros: null },
    })
    const doB = decidir(ofertas.get(EAN_B))
    assert.ok(doB.situacao === 'OK')
    assert.equal(doB.preco, 2090)
  })

  test('sem promoção vale o preço cheio', () => {
    const leitura = comPrimeiroCadastro({ price: '12.34', promotional_price: '0.00' })
    const observacao = decidir(lido(leitura).get(EAN_B))
    assert.ok(observacao.situacao === 'OK')
    assert.equal(observacao.preco, 1234)
  })

  for (const campos of [{ price: '' }, { price: 'consulte' }, { available: 'sim' }]) {
    test(`um campo ilegível (${JSON.stringify(campos)}) é INVALIDO`, () => {
      assert.equal(comPrimeiroCadastro(campos).tipo, 'INVALIDO')
    })
  }
})

describe('Tray: o parcelado sem juros', () => {
  const { lotes } = abrirLotes(tray, CONFIG, () => assert.fail('a Tray não tem preparo'))
  // gravação com as formas de pagamento; a de cima não as tem
  const comFormas = gravacaoDe(new URL('parcelas/', GRAVACOES), 'lote')

  function observada(corpo: string) {
    const observacao = decidir(lido(lotes.ler({ ...comFormas, corpo }, [EAN_A])).get(EAN_A))
    assert.ok(observacao.situacao === 'OK')
    return observacao
  }

  function parcelas(...formas: readonly (readonly [string, string])[]) {
    const busca = lerCorpoGravado(comFormas.corpo)
    const payment_option_details = formas.map(([plots, tax]) => ({ plots, tax }))
    for (const { Product } of busca.Products) Object.assign(Product, { payment_option_details })
    return observada(JSON.stringify(busca)).condicoes.parcelasSemJuros
  }

  test('o lote gravado traz 12x sem juros, sem unidade e sem à vista', () => {
    assert.deepEqual(observada(comFormas.corpo).condicoes, {
      venda: null,
      aVista: null,
      parcelasSemJuros: 12,
    })
  })

  test('vale a maior forma sem juros, e a com juros não conta', () => {
    assert.equal(parcelas(['1', '0.00'], ['6', '0.00'], ['12', '1.99']), 6)
  })

  test('só 1x, só com juros ou sem forma nenhuma não é parcelado sem juros', () => {
    assert.equal(parcelas(['1', '0.00']), null)
    assert.equal(parcelas(['12', '2.50']), null)
    assert.equal(parcelas(), null)
  })

  test('um corpo sem o campo dá null', () => {
    const semCampo = gravacaoDe(GRAVACOES, 'lote')
    assert.equal(observada(semCampo.corpo).condicoes.parcelasSemJuros, null)
  })

  for (const formas of [[{ plots: '', tax: null }], [{ plots: 12, tax: 0 }], 'indisponível']) {
    const nome = JSON.stringify(formas)
    test(`formas ${nome} não derrubam o lote: o preço é gravado e a condição fica nula`, () => {
      const busca = lerCorpoGravado(comFormas.corpo)
      const quebrados = busca.Products.filter(({ Product }) => Product.ean === EAN_B)
      for (const { Product } of quebrados)
        Object.assign(Product, { payment_option_details: formas })
      const corpo = JSON.stringify(busca)
      const ofertas = lido(lotes.ler({ ...comFormas, corpo }, [EAN_A, EAN_B]))
      const intacto = lido(lotes.ler(comFormas, [EAN_B]))
      const [doQuebrado, antes] = [decidir(ofertas.get(EAN_B)), decidir(intacto.get(EAN_B))]
      assert.ok(doQuebrado.situacao === 'OK' && antes.situacao === 'OK')
      assert.equal(doQuebrado.preco, antes.preco)
      assert.equal(doQuebrado.condicoes.parcelasSemJuros, null)
      assert.equal(observada(corpo).condicoes.parcelasSemJuros, 12)
    })
  }
})
