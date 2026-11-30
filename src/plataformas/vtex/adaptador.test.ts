import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { z } from 'zod'
import { fonteDasMigracoes } from '../../../scripts/fontes.ts'
import { decidir } from '../../dominio/observacao.ts'
import type { Cadastro } from '../conformidade.ts'
import { abrirLotes, conformidade, EAN_A, EAN_B, gravacaoDe, lido } from '../conformidade.ts'
import { vtex } from './adaptador.ts'
import { Busca } from './respostas.ts'

const GRAVACOES = new URL('./gravacoes/', import.meta.url)
const ORIGEM = 'https://www.telhanorte.com.br'
const CONFIG = { origem: ORIGEM, lote: 50 }

function comCadastro(corpo: string, { ean, reais, disponivel }: Cadastro): string {
  const busca = Busca.parse(JSON.parse(corpo))
  const modelo = busca.find((produto) => produto.items.some((item) => item.ean === ean))
  const copia = structuredClone(modelo)
  const oferta = copia?.items[0]?.sellers[0]?.commertialOffer
  assert.ok(copia && oferta)
  Object.assign(oferta, { Price: reais, ListPrice: reais, IsAvailable: disponivel })
  return JSON.stringify([...busca, copia])
}

const CAMPOS_INVALIDOS = [{ lote: 51 }, { lote: 0 }, { origem: 'http://www.telhanorte.com.br' }]

conformidade({
  adaptador: vtex,
  gravacoes: GRAVACOES,
  config: CONFIG,
  camposInvalidos: CAMPOS_INVALIDOS,
  origens: [ORIGEM],
  comCadastro,
})

for (const [loja, origem] of [
  ['copafer', 'https://www.copafer.com.br'],
  ['queroquero', 'https://www.queroquero.com.br'],
  ['amoedo', 'https://www.amoedo.com.br'],
] as const) {
  conformidade({
    adaptador: vtex,
    loja,
    gravacoes: new URL(`${loja}/`, GRAVACOES),
    config: z.looseObject({}).parse(fonteDasMigracoes(loja).config),
    camposInvalidos: CAMPOS_INVALIDOS,
    origens: [origem],
    comCadastro,
  })
}

describe('VTEX', () => {
  const { lotes } = abrirLotes(vtex, CONFIG, () => assert.fail('a VTEX não tem preparo'))
  const lote = gravacaoDe(GRAVACOES, 'lote')
  const [primeiro] = z.array(z.unknown()).parse(JSON.parse(lote.corpo))

  test('o pedido filtra os EANs no servidor e pede a página inteira', () => {
    assert.equal(
      lotes.pedido([EAN_A, EAN_B]).url,
      `${ORIGEM}/api/catalog_system/pub/products/search?fq=alternateIds_Ean:${EAN_A}` +
        `&fq=alternateIds_Ean:${EAN_B}&_from=0&_to=49`,
    )
  })

  test('a oferta leva preço em centavos, preço de lista, vendedor e endereço', () => {
    assert.deepEqual(decidir(lido(lotes.ler(lote, [EAN_B])).get(EAN_B)), {
      situacao: 'OK',
      preco: 2090,
      precoLista: 3090,
      vendedor: 'Vendedor inventado',
      url: `${ORIGEM}/produto-inventado-2/p`,
      cadastros: 1,
      condicoes: { venda: { por: 'OUTRA' }, aVista: null, parcelasSemJuros: 10 },
    })
  })

  test('a variante de outro EAN no mesmo produto não empresta o preço', () => {
    const produto = Busca.element.parse(primeiro)
    const variante = structuredClone(produto.items[0])
    assert.ok(variante)
    Object.assign(variante, { ean: EAN_B })
    const corpo = JSON.stringify([{ ...produto, items: [...produto.items, variante] }])
    const cabecalhos = { resources: '0-49/1' }
    const ofertas = lido(lotes.ler({ ...lote, cabecalhos, corpo }, [EAN_A]))
    assert.equal(ofertas.get(EAN_A)?.length, 1)
    assert.equal(ofertas.has(EAN_B), false)
  })

  test('sem o total no cabeçalho não há como saber se veio tudo', () => {
    assert.deepEqual(lotes.ler({ ...lote, cabecalhos: {} }, [EAN_A]), {
      tipo: 'INVALIDO',
      motivo: 'sem o total no cabeçalho resources',
    })
  })

  test('preço zero publicado é SEM_PRECO, não um preço', () => {
    const zerado = Busca.element.parse(structuredClone(primeiro))
    const oferta = zerado.items[0]?.sellers[0]?.commertialOffer
    assert.ok(oferta)
    Object.assign(oferta, { Price: 0, ListPrice: 0 })
    const resposta = {
      ...lote,
      cabecalhos: { resources: '0-49/1' },
      corpo: JSON.stringify([zerado]),
    }
    const ofertas = lido(lotes.ler(resposta, [EAN_A]))
    assert.equal(decidir(ofertas.get(EAN_A)).situacao, 'SEM_PRECO')
  })
})

describe('VTEX: a unidade e as parcelas', () => {
  const lote = gravacaoDe(GRAVACOES, 'lote')

  /** O cadastro por área da gravação (caixa de 2,5 m² a 10,90), com o que o teste muda nele. */
  function porArea(mudar: { readonly item?: object; readonly oferta?: object }) {
    const { lotes } = abrirLotes(vtex, CONFIG, () => assert.fail('a VTEX não tem preparo'))
    const busca = Busca.parse(JSON.parse(lote.corpo))
    const item = busca[0]?.items[0]
    const oferta = item?.sellers[0]?.commertialOffer
    assert.ok(item && oferta)
    Object.assign(item, mudar.item)
    Object.assign(oferta, mudar.oferta)
    const corpo = JSON.stringify(busca)
    const observacao = decidir(lido(lotes.ler({ ...lote, corpo }, [EAN_A])).get(EAN_A))
    assert.ok(observacao.situacao === 'OK')
    return observacao
  }

  test('por m² o preço é o publicado, e o multiplicador são os m² da caixa', () => {
    const observacao = porArea({})
    assert.equal(observacao.preco, 1090)
    assert.deepEqual(observacao.condicoes, {
      venda: { por: 'M2', m2PorCaixa: 2.5 },
      aVista: null,
      parcelasSemJuros: 10,
    })
  })

  for (const unitMultiplier of [null, 0]) {
    test(`m² com multiplicador ${unitMultiplier} segue por m², sem a caixa`, () => {
      const { preco, condicoes } = porArea({ item: { measurementUnit: 'M2', unitMultiplier } })
      assert.equal(preco, 1090)
      assert.deepEqual(condicoes.venda, { por: 'M2', m2PorCaixa: null })
    })
  }

  test('sem unidade, a loja não diz como vende', () => {
    assert.equal(porArea({ item: { measurementUnit: '' } }).condicoes.venda, null)
  })

  function parcelas(...pares: readonly (readonly [number, number])[]) {
    const Installments = pares.map(([NumberOfInstallments, InterestRate]) => ({
      NumberOfInstallments,
      InterestRate,
    }))
    return porArea({ oferta: { Installments } }).condicoes.parcelasSemJuros
  }

  test('vale a maior parcela sem juros, e a com juros não conta', () => {
    assert.equal(parcelas([1, 0], [7, 0], [3, 0], [12, 1.99]), 7)
  })

  test('só 1x, só com juros ou lista vazia não é parcelado sem juros', () => {
    assert.equal(parcelas([1, 0]), null)
    assert.equal(parcelas([1, 0], [12, 1.99]), null)
    assert.equal(parcelas(), null)
    assert.equal(porArea({ oferta: { Installments: undefined } }).condicoes.parcelasSemJuros, null)
  })

  test('uma parcela Pix menor que o Price não vira à vista', () => {
    const pix = {
      PaymentSystemName: 'Pix',
      NumberOfInstallments: 1,
      InterestRate: 0,
      Value: 9.9,
    }
    const busca = JSON.parse(lote.corpo)
    busca[0].items[0].sellers[0].commertialOffer.Installments = [pix]
    const { lotes } = abrirLotes(vtex, CONFIG, () => assert.fail('a VTEX não tem preparo'))
    const corpo = JSON.stringify(busca)
    const observacao = decidir(lido(lotes.ler({ ...lote, corpo }, [EAN_A])).get(EAN_A))
    assert.ok(observacao.situacao === 'OK')
    assert.equal(observacao.condicoes.aVista, null)
  })
})

describe('VTEX: uma condição fora da forma', () => {
  const { lotes } = abrirLotes(vtex, CONFIG, () => assert.fail('a VTEX não tem preparo'))
  const lote = gravacaoDe(GRAVACOES, 'lote')

  for (const Installments of [null, [{ NumberOfInstallments: null, InterestRate: null }]]) {
    const nome = JSON.stringify(Installments)
    test(`${nome} não derruba o lote: o preço é gravado e a condição fica nula`, () => {
      const busca = JSON.parse(lote.corpo)
      const item = busca[0].items[0]
      Object.assign(item, { measurementUnit: 7, unitMultiplier: 'um' })
      item.sellers[0].commertialOffer.Installments = Installments
      const corpo = JSON.stringify(busca)
      const ofertas = lido(lotes.ler({ ...lote, corpo }, [EAN_A, EAN_B]))
      const doQuebrado = decidir(ofertas.get(EAN_A))
      assert.ok(doQuebrado.situacao === 'OK')
      assert.equal(doQuebrado.preco, 1090)
      assert.deepEqual(doQuebrado.condicoes, { venda: null, aVista: null, parcelasSemJuros: null })
      const inteiro = decidir(ofertas.get(EAN_B))
      assert.ok(inteiro.situacao === 'OK')
      assert.deepEqual([inteiro.preco, inteiro.condicoes.parcelasSemJuros], [2090, 10])
    })
  }
})
