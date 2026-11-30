import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, before, describe, test } from 'node:test'
import { promisify } from 'node:util'
import type { RodadaDeTeste } from '../src/banco/semente-de-teste.ts'
import { abrirBancoSemeado, ok } from '../src/banco/semente-de-teste.ts'
import { urlDoBancoDeTeste } from '../src/config.ts'

const executar = promisify(execFile)
const SCRIPT = join(import.meta.dirname, 'paridade.ts')

const [A, B, C, D, REPETIDO] = [1, 2, 3, 4, 5].map((n) => `200000000001${n}`)
const PRODUTOS = [A, B, C, D, REPETIDO, REPETIDO].map((ean = '', indice) => ({
  codprod: String(indice + 1),
  ean,
  descricao: `Item de teste ${indice + 1}`,
}))

/** As colunas que o db.py do MetalPrice cria e o script lê, com o EAN de cada codprod. */
const ESQUEMA = `
CREATE TABLE produtos (codprod TEXT PRIMARY KEY, ean TEXT NOT NULL);
CREATE TABLE pesquisas (
  id INTEGER PRIMARY KEY AUTOINCREMENT, iniciada_em TEXT NOT NULL, concluida_em TEXT,
  situacao TEXT NOT NULL, escopo TEXT);
CREATE TABLE precos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pesquisa_id INTEGER NOT NULL, codprod TEXT NOT NULL,
  concorrente TEXT NOT NULL, situacao TEXT NOT NULL, preco REAL);
`

type Linha = readonly [codprod: string, loja: string, situacao: string, preco: number | null]
type Pesquisa = { situacao: string; iniciadaEm: string; linhas: readonly Linha[] }

const pasta = mkdtempSync(join(tmpdir(), 'paridade-'))
let arquivos = 0

/** Em WAL, como o MetalPrice deixa o dele (db.py). */
function metalprice(pesquisas: readonly Pesquisa[]): string {
  const caminho = join(pasta, `metalprice-${arquivos++}.db`)
  const banco = new DatabaseSync(caminho)
  banco.exec(`PRAGMA journal_mode=WAL; ${ESQUEMA}`)
  const produto = banco.prepare('INSERT INTO produtos VALUES (?, ?)')
  // 99 só existe no MetalPrice
  for (const { codprod, ean } of PRODUTOS) produto.run(codprod, ean)
  produto.run('99', '2000000000099')
  for (const { situacao, iniciadaEm, linhas } of pesquisas) {
    const { lastInsertRowid } = banco
      .prepare('INSERT INTO pesquisas (iniciada_em, situacao, escopo) VALUES (?, ?, ?)')
      .run(iniciadaEm, situacao, 'todas as marcas')
    for (const linha of linhas) {
      banco
        .prepare(
          'INSERT INTO precos (pesquisa_id, codprod, concorrente, situacao, preco) VALUES (?,?,?,?,?)',
        )
        .run(lastInsertRowid, ...linha)
    }
  }
  banco.close()
  return caminho
}

const NO_DIA: Pesquisa = {
  situacao: 'CONCLUIDA',
  // 23h em Brasília já é o dia seguinte em UTC: o dia é o de Brasília
  iniciadaEm: '2026-11-30T23:00:00-03:00',
  linhas: [
    ['1', 'TELHA_NORTE', 'OK', 19.99],
    ['2', 'TELHA_NORTE', 'OK', 10],
    ['3', 'TELHA_NORTE', 'SEM_ESTOQUE', 5.5],
    ['5', 'TELHA_NORTE', 'OK', 7],
    ['6', 'TELHA_NORTE', 'OK', 7],
    ['99', 'TELHA_NORTE', 'OK', 1],
    ['1', 'CONDEC', 'SEM_LINK', null],
    ['1', 'ABC', 'NAO_ENCONTRADO', null],
    ['1', 'DEXCO', 'OK', 1],
  ],
}

function concluida(loja: string, observadas: RodadaDeTeste['observadas'], em: string) {
  return { loja, em: new Date(em), situacao: 'CONCLUIDA' as const, observadas }
}

const NOSSAS: readonly RodadaDeTeste[] = [
  concluida('telhanorte', { 1: ok(500) }, '2026-11-23T09:00:00Z'),
  concluida(
    'telhanorte',
    {
      1: ok(1999),
      2: ok(1100),
      3: { situacao: 'NAO_ENCONTRADO' },
      4: ok(100),
      5: ok(700),
      6: ok(700),
    },
    '2026-11-30T09:00:00Z',
  ),
  concluida('condec', { 1: { situacao: 'NAO_ENCONTRADO' } }, '2026-11-30T09:30:00Z'),
  concluida('abc', { 1: { situacao: 'NAO_ENCONTRADO' } }, '2026-11-30T10:00:00Z'),
]

let banco: Awaited<ReturnType<typeof abrirBancoSemeado>>

before(async () => {
  banco = await abrirBancoSemeado(urlDoBancoDeTeste(), { produtos: PRODUTOS })
  await banco.gravar(NOSSAS)
})

after(async () => {
  rmSync(pasta, { recursive: true })
  await banco.apagar()
})

function rodar(arquivo: string) {
  return executar(process.execPath, [SCRIPT, arquivo], {
    env: { LEITOR_DATABASE_URL: banco.urlDoLeitor },
  })
}

describe('scripts/paridade.ts', () => {
  test('compara por EAN o que os dois cobrem e classifica cada linha', async () => {
    const arquivo = metalprice([
      { ...NO_DIA, linhas: [['1', 'TELHA_NORTE', 'OK', 1]] },
      NO_DIA,
      // as que não fecharam concluídas não entram, mesmo sendo mais novas
      { situacao: 'CANCELADA', iniciadaEm: '2026-11-30T23:30:00-03:00', linhas: [] },
      { situacao: 'FALHOU', iniciadaEm: '2026-11-30T23:40:00-03:00', linhas: [] },
    ])
    const antes = readFileSync(arquivo)

    const { stdout } = await rodar(arquivo)

    assert.deepEqual(
      stdout.split('\n').filter((linha) => /^\| \S+ \| \d{13} \|/.test(linha)),
      [
        `| telhanorte | ${A} | OK | 19,99 | OK | 19,99 | igual |`,
        `| telhanorte | ${B} | OK | 10,00 | OK | 11,00 | preço diferente |`,
        `| telhanorte | ${C} | SEM_ESTOQUE | 5,50 | NAO_ENCONTRADO | - | situação diferente |`,
        `| telhanorte | ${REPETIDO} | OK | 7,00 | OK | 7,00 | igual |`,
        `| condec | ${A} | SEM_LINK | - | NAO_ENCONTRADO | - | situação diferente |`,
        `| abc | ${A} | NAO_ENCONTRADO | - | NAO_ENCONTRADO | - | igual |`,
      ],
    )
    assert.match(stdout, /pesquisa 2 do MetalPrice, 2026-11-30T23:00:00-03:00, todas as marcas/)
    assert.match(
      stdout,
      /^\| telhanorte \| 2026-11-30T09:00:00\.000Z CONCLUIDA \| 2 \| 1 \| 1 \| 1 \| 1 \|$/m,
    )
    assert.deepEqual(readFileSync(arquivo), antes)
  })

  test('sem rodada do mesmo dia numa das três, não compara', async () => {
    const arquivo = metalprice([{ ...NO_DIA, iniciadaEm: '2026-11-23T08:00:00-03:00' }])
    await assert.rejects(rodar(arquivo), /sem rodada em 2026-11-23 em: condec, abc/)
  })

  test('arquivo sem pesquisa concluída é recusado', async () => {
    const arquivo = metalprice([{ ...NO_DIA, situacao: 'RODANDO' }])
    await assert.rejects(rodar(arquivo), /nenhuma pesquisa CONCLUIDA/)
  })

  test('um caminho que não existe é recusado sem criar o arquivo', async () => {
    const ausente = join(pasta, 'nao-existe.db')
    await assert.rejects(rodar(ausente))
    assert.throws(() => readFileSync(ausente), /ENOENT/)
  })
})
