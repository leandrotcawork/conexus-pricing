import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { PLATAFORMAS } from '../src/dominio/fonte.ts'
import { FonteCodigo } from '../src/dominio/marcas.ts'

const MIGRACOES = join(import.meta.dirname, '../migrations')
/** Uma linha de `INSERT INTO precos.fonte`: código, nome, plataforma e a config em JSON. */
const LINHA = /\('([^']+)',\s*'(?:[^']|'')+',\s*'([^']+)',\s*'(\{[^']*\})'\)/g

/** Um `UPDATE` que acrescenta chaves à config de uma loja. */
const ACRESCIMO = /SET config = config \|\| '(\{[^']*\})'\s+WHERE codigo = '([^']+)'/g

const FonteSemeada = z.object({
  codigo: FonteCodigo,
  plataforma: z.enum(PLATAFORMAS),
  config: z.json(),
})
type FonteSemeada = z.infer<typeof FonteSemeada>

/**
 * As lojas como as migrações as deixam, para rodar uma sem banco. O `tokenReserva` é gravado à
 * mão no banco e fica de fora.
 */
export function fontesDasMigracoes(): readonly FonteSemeada[] {
  const sql = readdirSync(MIGRACOES)
    .sort()
    .map((pasta) => readFileSync(join(MIGRACOES, pasta, 'migration.sql'), 'utf8'))
    .join('\n')
  const acrescimos = [...sql.matchAll(ACRESCIMO)]
  return [...sql.matchAll(LINHA)].map(([, codigo, plataforma, config = '']) => {
    const depois = acrescimos
      .filter(([, , loja]) => loja === codigo)
      .map(([, chaves = '']) => JSON.parse(chaves))
    const inteira = Object.assign(JSON.parse(config), ...depois)
    return FonteSemeada.parse({ codigo, plataforma, config: inteira })
  })
}

export function fonteDasMigracoes(codigo: string): FonteSemeada {
  const fontes = fontesDasMigracoes()
  const fonte = fontes.find((semeada) => semeada.codigo === codigo)
  if (fonte) return fonte
  const conhecidas = fontes.map((semeada) => semeada.codigo).join(', ')
  throw new Error(`loja desconhecida; as das migrações são: ${conhecidas}`)
}
