import type { AVista, Condicoes, Venda } from '../../dominio/condicoes.ts'
import { M2PorCaixa } from '../../dominio/condicoes.ts'
import { centavosDeReais } from '../../dominio/marcas.ts'
import type { Oferta } from '../../dominio/observacao.ts'
import type { Cadastro } from './respostas.ts'

function vendaDe({ attributes, prices }: Cadastro): Venda | null {
  const unidade = attributes?.find(({ name }) => name.trim().toLowerCase() === 'unidade')?.value
  if (unidade !== undefined && /^m(2|²)$/i.test(unidade.trim())) {
    const m2 = M2PorCaixa.safeParse(prices?.multiplicationFactor)
    return m2.success ? { por: 'M2', m2PorCaixa: m2.data } : { por: 'EMBALAGEM' }
  }
  // fora do m², um fator não diz a medida da embalagem
  if ((prices?.multiplicationFactor ?? 1) !== 1) return { por: 'EMBALAGEM' }
  return unidade === undefined ? null : { por: 'OUTRA' }
}

type EmReais = (reais: number) => ReturnType<typeof centavosDeReais>

function pixDe({ prices }: Cadastro, emReais: EmReais): AVista | null {
  const plano = prices?.installmentPlans?.find(({ displayName }) => /pix/i.test(displayName))
  const valor = plano?.installments.find(({ number }) => number === 1)?.value
  const preco = valor === undefined ? null : emReais(valor)
  return preco === null ? null : { preco, meio: 'PIX', origem: 'API' }
}

function parcelasSemJurosDe({ prices }: Cadastro): number | null {
  const melhor = prices?.bestInstallment
  return melhor && !melhor.fees && melhor.number >= 2 ? melhor.number : null
}

/**
 * Na Wake o preço de um piso é o da caixa, e `multiplicationFactor` são os m² dela: com a unidade
 * M2, todo valor sai dividido, para o preço ser o do m² como nas outras lojas.
 */
export function valoresDe(cadastro: Cadastro): Pick<Oferta, 'preco' | 'precoLista' | 'condicoes'> {
  const venda = vendaDe(cadastro)
  const divisor = venda?.por === 'M2' ? (venda.m2PorCaixa ?? 1) : 1
  function emReais(reais: number) {
    return centavosDeReais(reais / divisor)
  }
  const { prices } = cadastro
  const condicoes: Condicoes = {
    venda,
    aVista: pixDe(cadastro, emReais),
    parcelasSemJuros: parcelasSemJurosDe(cadastro),
  }
  return {
    preco: prices && emReais(prices.price),
    precoLista: prices && emReais(prices.listPrice),
    condicoes,
  }
}
