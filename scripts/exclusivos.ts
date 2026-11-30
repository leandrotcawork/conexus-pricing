/**
 * Quantos produtos cada loja nova tem OK, na última rodada que dá preço dela, que nenhuma das
 * principais vende (OK ou SEM_ESTOQUE) na última rodada que dá preço. Só lê o banco, com a role de
 * leitura.
 */
import { abrirBanco, fecharBanco } from '../src/banco/conexao.ts'
import { medirExclusivos } from '../src/banco/exclusivos.ts'
import { configDaLeitura } from '../src/config.ts'

const banco = abrirBanco(configDaLeitura().urlDoBanco)
try {
  const { principais, novas } = await medirExclusivos(banco)
  const usadas = principais.map(
    ({ loja, agendadaPara }) => `${loja}: ${agendadaPara?.toISOString()}`,
  )
  console.log(`Rodadas das principais: ${usadas.join(', ')}\n`)
  console.log('| loja | rodada | OK | só ela acha |')
  console.log('| --- | --- | --- | --- |')
  for (const { loja, medida } of novas) {
    const colunas = medida
      ? [medida.agendadaPara.toISOString(), medida.ok, medida.soEla]
      : ['sem rodada com preço', '-', '-']
    console.log(`| ${[loja, ...colunas].join(' | ')} |`)
  }
} finally {
  await fecharBanco(banco)
}
