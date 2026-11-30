import { defineConfig } from '@neon/config/v1'
import { empacotarComCrawlee, empacotarComSkill } from './scripts/empacotar.ts'
import { fontesDasMigracoes } from './scripts/fontes.ts'
import { valoresDaPublicacao } from './src/config.ts'

const valores = valoresDaPublicacao()

/** `required` faz o deploy falhar sem o valor, e importar este arquivo nunca falha. */
function obrigatoria(value: string | undefined) {
  return { value, required: true }
}

/** Para pausar uma loja, ponha o código dela aqui e publique: o gatilho fica, desligado. */
const PAUSADAS: readonly string[] = []

/** Segunda-feira às 09:00 UTC, 6h em Brasília. */
const PRIMEIRA_RODADA_MIN = 9 * 60
// mais que os 13 minutos de uma entrega e a reentrega de 15: uma loja por vez no caso comum
const ENTRE_LOJAS_MIN = 30

/** Um por loja das migrações, na ordem delas: uma loja nova não muda o horário das outras. */
export function gatilhosSemanais(pausadas: readonly string[]) {
  const lojas = fontesDasMigracoes().map(({ codigo }) => String(codigo))
  const desconhecida = pausadas.find((pausada) => !lojas.includes(pausada))
  if (desconhecida) throw new Error(`PAUSADAS tem uma loja que não existe: ${desconhecida}`)
  return Object.fromEntries(
    lojas.map((loja, ordem) => {
      const minuto = PRIMEIRA_RODADA_MIN + ordem * ENTRE_LOJAS_MIN
      const gatilho = {
        type: 'schedule' as const,
        function: 'coleta',
        functionPath: `/${loja}`,
        cron: `${minuto % 60} ${Math.floor(minuto / 60)} * * 1`,
        // declarado sempre: cada publicação impõe o que está no arquivo
        enabled: !pausadas.includes(loja),
      }
      return [`coleta-${loja}`, gatilho] as const
    }),
  )
}

export default defineConfig({
  triggers: gatilhosSemanais(PAUSADAS),
  functions: {
    coleta: {
      name: 'coleta de precos',
      source: 'src/funcoes/coleta.ts',
      bundler: empacotarComCrawlee,
      env: { COLETOR_DATABASE_URL: obrigatoria(valores.coletorUrl) },
    },
    mcp: {
      name: 'mcp de precos',
      source: 'src/funcoes/mcp.ts',
      bundler: empacotarComSkill,
      env: {
        LEITOR_DATABASE_URL: obrigatoria(valores.leitorUrl),
        MCP_TOKEN: obrigatoria(valores.mcpToken),
      },
    },
  },
})
