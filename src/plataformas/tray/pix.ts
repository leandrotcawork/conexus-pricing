/** O Pix da Tray não vem na web_api: a loja declara um desconto na página do produto. */
import type { AVista } from '../../dominio/condicoes.ts'
import { Centavos, centavosDeReais } from '../../dominio/marcas.ts'
import type { RespostaHttp } from '../contrato.ts'

const DESCONTO = /data-descontopix="(\d{1,2}(?:\.\d+)?)%"/
const PRECO_NO_PIX = /id="price_pix"[^>]*>\s*R\$(?:\s|&nbsp;)*(\d{1,3}(?:\.\d{3})*,\d{2})\s*</
const PRECO_DE_VENDA = /"priceSell":"(\d+(?:\.\d+)?)"/
const TOLERANCIA_EM_CENTAVOS = 1

export type Marcas = {
  readonly percentual: number
  readonly pix: Centavos
  readonly venda: Centavos
}

/** null se falta uma das três marcas da página ou se uma delas não é um valor. */
export function marcasDaPagina(html: string): Marcas | null {
  const percentual = Number(DESCONTO.exec(html)?.[1])
  const noPix = PRECO_NO_PIX.exec(html)?.[1]?.replaceAll('.', '').replace(',', '.')
  const pix = centavosDeReais(Number(noPix))
  const venda = centavosDeReais(Number(PRECO_DE_VENDA.exec(html)?.[1]))
  if (!(percentual > 0) || pix === null || venda === null) return null
  return { percentual, pix, venda }
}

function comDesconto(preco: Centavos, percentual: number): Centavos {
  const comODesconto = Centavos.safeParse(Math.round((preco * (100 - percentual)) / 100))
  // um preço de um centavo não tem do que descontar
  return comODesconto.data ?? preco
}

/** O percentual só vale se reproduz o preço no Pix que a própria página mostra. */
export function descontoConferido(pagina: RespostaHttp | null): number | null {
  const marcas = pagina?.status === 200 ? marcasDaPagina(pagina.corpo) : null
  if (!marcas) return null
  const diferenca = Math.abs(comDesconto(marcas.venda, marcas.percentual) - marcas.pix)
  return diferenca <= TOLERANCIA_EM_CENTAVOS ? marcas.percentual : null
}

export function aVistaDe(preco: Centavos | null, percentual: number | null): AVista | null {
  if (preco === null || percentual === null) return null
  return { preco: comDesconto(preco, percentual), meio: 'PIX', origem: 'DERIVADO_DA_LOJA' }
}
