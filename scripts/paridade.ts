/**
 * Compara, por EAN, o preço e a situação que o MetalPrice e a coleta nova viram no mesmo dia nas
 * lojas principais. Recebe uma cópia do metalprice.db. Não escreve em nenhum dos dois bancos.
 */
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { abrirBanco, fecharBanco } from '../src/banco/conexao.ts'
import { observadasPorEan, rodadasDasPrincipais } from '../src/banco/paridade.ts'
import { configDaLeitura } from '../src/config.ts'
import { LOJAS_PRINCIPAIS } from '../src/dominio/fonte.ts'
import { lerMetalPrice } from './metalprice.ts'

const USO = 'uso: node scripts/paridade.ts <cópia do metalprice.db>'
const CLASSES = ['igual', 'preço diferente', 'situação diferente'] as const

type Leitura = { readonly ean: string; readonly situacao: string; readonly centavos: number | null }
/** O que um lado disse de um EAN; dois cadastros do mesmo EAN que discordam aparecem os dois. */
type Dito = { readonly situacoes: string; readonly precos: string }

/** en-CA escreve a data como AAAA-MM-DD. */
const DIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' })

function reais(centavos: number | null): string {
  return centavos === null ? '-' : (centavos / 100).toFixed(2).replace('.', ',')
}

function porEan(leituras: readonly Leitura[]): ReadonlyMap<string, Dito> {
  const ditas = Map.groupBy(leituras, ({ ean }) => ean)
  return new Map(
    [...ditas].map(([ean, doEan]) => {
      const distintas = [
        ...new Map(doEan.map((l) => [`${l.situacao} ${l.centavos}`, l])).entries(),
      ].sort(([a], [b]) => a.localeCompare(b))
      const situacoes = distintas.map(([, l]) => l.situacao).join(' e ')
      const precos = distintas.map(([, l]) => reais(l.centavos)).join(' e ')
      return [ean, { situacoes, precos }]
    }),
  )
}

function classificar(antigo: Dito, novo: Dito): (typeof CLASSES)[number] {
  if (antigo.situacoes !== novo.situacoes) return 'situação diferente'
  return antigo.precos === novo.precos ? 'igual' : 'preço diferente'
}

function comparar(antigas: readonly Leitura[], novas: readonly Leitura[]) {
  const [antigo, novo] = [porEan(antigas), porEan(novas)]
  const cobertos = [...antigo].flatMap(([ean, dito]) => {
    const outro = novo.get(ean)
    return outro ? [{ ean, antigo: dito, novo: outro, classe: classificar(dito, outro) }] : []
  })
  return {
    linhas: cobertos.sort((a, b) => a.ean.localeCompare(b.ean)),
    soNoMetalPrice: antigo.size - cobertos.length,
    soNaNova: novo.size - cobertos.length,
  }
}

function tabela(cabecalho: readonly string[], linhas: readonly (readonly (string | number)[])[]) {
  const todas = [cabecalho, cabecalho.map(() => '---'), ...linhas]
  return todas.map((colunas) => `| ${colunas.join(' | ')} |`).join('\n')
}

const { positionals } = parseArgs({ allowPositionals: true })
const [arquivo] = z.tuple([z.string()], USO).parse(positionals)
const { pesquisa, leituras } = lerMetalPrice(arquivo)
const dia = DIA.format(new Date(pesquisa.iniciadaEm))

const banco = abrirBanco(configDaLeitura().urlDoBanco)
try {
  const rodadas = await rodadasDasPrincipais(banco)
  const doDia = LOJAS_PRINCIPAIS.map((loja) => ({
    loja,
    rodada: rodadas.find((r) => r.loja === loja && DIA.format(r.agendadaPara) === dia),
  }))
  const faltam = doDia.filter(({ rodada }) => !rodada).map(({ loja }) => loja)
  if (faltam.length > 0) throw new Error(`sem rodada em ${dia} em: ${faltam.join(', ')}`)
  const comparadas = await Promise.all(
    doDia.flatMap(({ loja, rodada }) =>
      rodada
        ? [
            observadasPorEan(banco, rodada.id).then((novas) => {
              const antigas = leituras.filter((leitura) => leitura.loja === loja)
              return { loja, rodada, ...comparar(antigas, novas) }
            }),
          ]
        : [],
    ),
  )
  const { id, iniciadaEm, escopo } = pesquisa
  console.log(
    `Dia ${dia}: pesquisa ${id} do MetalPrice, ${iniciadaEm}, ${escopo ?? 'sem escopo'}\n`,
  )
  const resumo = comparadas.map(({ loja, rodada, linhas, soNoMetalPrice, soNaNova }) => [
    loja,
    `${rodada.agendadaPara.toISOString()} ${rodada.situacao}`,
    ...CLASSES.map((classe) => linhas.filter((linha) => linha.classe === classe).length),
    soNoMetalPrice,
    soNaNova,
  ])
  const colunasDoResumo = ['loja', 'rodada nova', ...CLASSES, 'só no MetalPrice', 'só na nova']
  console.log(`${tabela(colunasDoResumo, resumo)}\n`)
  const detalhe = comparadas.flatMap(({ loja, linhas }) =>
    linhas.map(({ ean, antigo, novo, classe }) => [
      loja,
      ean,
      antigo.situacoes,
      antigo.precos,
      novo.situacoes,
      novo.precos,
      classe,
    ]),
  )
  const colunas = ['loja', 'EAN', 'MetalPrice', 'preço', 'nova', 'preço', 'diferença']
  console.log(tabela(colunas, detalhe))
} finally {
  await fecharBanco(banco)
}
