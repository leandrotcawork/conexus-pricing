import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { decidir } from '../../dominio/observacao.ts'
import type { Cadastro } from '../conformidade.ts'
import { abrirLotes, conformidade, EAN_A, EAN_B, gravacaoDe, lido } from '../conformidade.ts'
import type { RespostaHttp } from '../contrato.ts'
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

const PAGINA = `${ORIGEM}/produto-inventado-1`
const CONFIG_COM_PIX = { ...CONFIG, paginaPix: PAGINA }

conformidade({
  adaptador: tray,
  loja: 'com a página do Pix',
  gravacoes: GRAVACOES,
  config: CONFIG_COM_PIX,
  camposInvalidos: [
    { paginaPix: 'http://www.condec.com.br/p' },
    { paginaPix: 'https://outra.example.com/p' },
  ],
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

describe('Tray: o Pix pelo desconto que a loja declara', () => {
  // a página gravada declara 5%, e 1234.50 com 5% são os R$ 1.172,78 que ela mostra
  const pagina = gravacaoDe(GRAVACOES, 'preparo')
  const lote = gravacaoDe(GRAVACOES, 'lote')

  function preparado(resposta: RespostaHttp | null) {
    const aberto = tray.abrir(CONFIG_COM_PIX)
    assert.ok(aberto.tipo === 'ABERTO' && aberto.plano.tipo === 'COM_PREPARO')
    const preparo = aberto.plano.lerPreparo(resposta)
    assert.ok(preparo.tipo === 'PREPARADO')
    const observacao = decidir(lido(preparo.lotes.ler(lote, [EAN_B])).get(EAN_B))
    assert.ok(observacao.situacao === 'OK')
    return { avisos: preparo.avisos, observacao, pedido: aberto.plano.preparo }
  }

  function comTroca(de: string, para: string) {
    assert.ok(pagina.corpo.includes(de), de)
    return preparado({ ...pagina, corpo: pagina.corpo.replace(de, para) })
  }

  test('o preparo é um GET da página da config', () => {
    const { url, metodo } = preparado(pagina).pedido
    assert.deepEqual([url, metodo], [PAGINA, 'GET'])
  })

  test('a página coerente dá o Pix derivado de cada preço', () => {
    const { avisos, observacao } = preparado(pagina)
    assert.deepEqual(avisos, [])
    assert.equal(observacao.preco, 2090)
    // 2090 − 5% = 1985,5, arredondado
    assert.deepEqual(observacao.condicoes.aVista, {
      preco: 1986,
      meio: 'PIX',
      origem: 'DERIVADO_DA_LOJA',
    })
  })

  test('um centavo de diferença na página ainda confere', () => {
    for (const noPix of ['1.172,77', '1.172,79']) {
      const { avisos, observacao } = comTroca('1.172,78', noPix)
      assert.deepEqual(avisos, [])
      assert.equal(observacao.condicoes.aVista?.preco, 1986)
    }
  })

  const SEM_REFERENCIA = {
    'dois centavos de diferença': () => comTroca('1.172,78', '1.172,80'),
    'o Pix da página é o próprio preço': () => comTroca('1.172,78', '1.234,50'),
    'sem o desconto declarado': () => comTroca('data-descontopix="5%"', ''),
    'desconto zero, com a página coerente': () => {
      const corpo = pagina.corpo.replace('"5%"', '"0%"').replace('1.172,78', '1.234,50')
      return preparado({ ...pagina, corpo })
    },
    'sem o preço no Pix': () => comTroca('id="price_pix"', 'id="outro"'),
    'sem o preço de venda': () => comTroca('"priceSell"', '"outro"'),
    'a página respondeu 404': () => preparado({ ...pagina, status: 404 }),
    'a página não respondeu': () => preparado(null),
  }

  for (const [caso, preparar] of Object.entries(SEM_REFERENCIA)) {
    test(`${caso}: o preço sai sem Pix, com o aviso`, () => {
      const { avisos, observacao } = preparar()
      assert.deepEqual(avisos, [{ tipo: 'PIX_SEM_REFERENCIA' }])
      assert.equal(observacao.preco, 2090)
      assert.deepEqual(observacao.condicoes, {
        venda: null,
        aVista: null,
        parcelasSemJuros: null,
      })
    })
  }
})
