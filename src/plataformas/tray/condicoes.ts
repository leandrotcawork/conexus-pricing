import type { Condicoes } from '../../dominio/condicoes.ts'
import type { Cadastro } from './respostas.ts'

function parcelasSemJurosDe({ payment_option_details: formas }: Cadastro): number | null {
  const semJuros = (formas ?? []).filter(({ tax }) => tax === 0)
  const maior = Math.max(0, ...semJuros.map(({ plots }) => plots))
  return maior >= 2 ? maior : null
}

export function condicoesDe(cadastro: Cadastro): Condicoes {
  // a web_api não mostra a unidade de venda nem o Pix
  return { venda: null, aVista: null, parcelasSemJuros: parcelasSemJurosDe(cadastro) }
}
