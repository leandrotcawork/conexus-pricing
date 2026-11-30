import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { promisify } from 'node:util'
import type { RodadaDeTeste } from '../src/banco/semente-de-teste.ts'
import { abrirBancoSemeado, ok } from '../src/banco/semente-de-teste.ts'
import { urlDoBancoDeTeste } from '../src/config.ts'

const executar = promisify(execFile)
const SCRIPT = join(import.meta.dirname, 'exclusivos.ts')

const PRODUTOS = ['1', '2', '3', '4', '5'].map((codprod) => ({
  codprod,
  ean: `200000000001${codprod}`,
  descricao: `Item de teste ${codprod}`,
}))

const SEMANA_PASSADA = new Date('2026-11-23T09:00:00Z')
const ESTA = new Date('2026-11-30T09:00:00Z')
const SEM_ESTOQUE = { situacao: 'SEM_ESTOQUE', precoCentavos: 100 } as const
const NAO_ENCONTRADO = { situacao: 'NAO_ENCONTRADO' } as const

function concluida(loja: string, observadas: RodadaDeTeste['observadas'], em = ESTA) {
  return { loja, em, situacao: 'CONCLUIDA' as const, observadas }
}

function suspeita(loja: string, observadas: RodadaDeTeste['observadas']) {
  return { loja, em: ESTA, situacao: 'SUSPEITA' as const, observadas }
}

const PRINCIPAIS = [
  concluida('telhanorte', { 1: ok(100), 2: SEM_ESTOQUE }),
  concluida('condec', { 3: NAO_ENCONTRADO }),
  // o OK de uma rodada antiga da principal não conta mais: a SUSPEITA também dá preço
  concluida('abc', { 4: ok(100) }, SEMANA_PASSADA),
  suspeita('abc', { 4: NAO_ENCONTRADO }),
]

async function semear(rodadas: readonly RodadaDeTeste[]) {
  const banco = await abrirBancoSemeado(urlDoBancoDeTeste(), {
    produtos: PRODUTOS,
    todasAsLojas: true,
  })
  await banco.gravar(rodadas)
  return {
    rodar: () =>
      executar(process.execPath, [SCRIPT], { env: { LEITOR_DATABASE_URL: banco.urlDoLeitor } }),
    [Symbol.asyncDispose]: () => banco.apagar(),
  }
}

function linhaDa(saida: string, loja: string) {
  return saida.split('\n').find((linha) => linha.startsWith(`| ${loja} |`))
}

describe('scripts/exclusivos.ts', () => {
  test('conta o OK da loja nova que nenhuma principal vende, na última com preço', async () => {
    await using banco = await semear([
      ...PRINCIPAIS,
      // 1 e 2 a principal vende, o 2 sem estoque; 3 e 4 não; 5 a loja nova não tem à venda
      concluida('balaroti', { 1: ok(90), 2: ok(90), 3: ok(90), 4: ok(90), 5: SEM_ESTOQUE }),
      concluida('copafer', { 3: ok(80), 5: ok(80) }, SEMANA_PASSADA),
      suspeita('copafer', { 1: ok(80), 5: ok(80) }),
    ])

    const { stdout } = await banco.rodar()

    assert.equal(linhaDa(stdout, 'balaroti'), '| balaroti | 2026-11-30T09:00:00.000Z | 4 | 2 |')
    assert.equal(linhaDa(stdout, 'copafer'), '| copafer | 2026-11-30T09:00:00.000Z | 2 | 1 |')
    assert.equal(linhaDa(stdout, 'amoedo'), '| amoedo | sem rodada com preço | - | - |')
    assert.match(stdout, /abc: 2026-11-30T09:00:00\.000Z/)
    for (const principal of ['telhanorte', 'condec', 'abc']) {
      assert.equal(linhaDa(stdout, principal), undefined)
    }
  })

  test('sem rodada com preço de uma principal, não mede: a conta sairia inflada', async () => {
    await using banco = await semear([
      ...PRINCIPAIS.filter(({ loja }) => loja !== 'condec'),
      concluida('balaroti', { 1: ok(90) }),
    ])

    await assert.rejects(banco.rodar(), /sem rodada com preço em: condec/)
  })
})
