import { z } from 'zod'

/** A Tray manda dinheiro como texto com ponto decimal. */
const Reais = z
  .string()
  .regex(/^\d+(\.\d+)?$/)
  .transform(Number)

const Inteiro = z.string().regex(/^\d+$/).transform(Number)

/** Uma forma de pagamento, com o máximo de parcelas dela e a taxa. */
const FormaDePagamento = z.object({ plots: Inteiro, tax: Reais })

export const Busca = z.object({
  paging: z.object({ total: z.number().int() }),
  Products: z.array(
    z.object({
      Product: z.object({
        ean: z.string().nullable(),
        price: Reais,
        promotional_price: Reais,
        available: z.enum(['0', '1']),
        url: z.object({ https: z.string() }),
        // fora da forma, a condição fica nula; não invalida o lote nem o preço
        payment_option_details: z.array(FormaDePagamento).nullish().catch(null),
      }),
    }),
  ),
})
export type Busca = z.infer<typeof Busca>
export type Cadastro = Busca['Products'][number]['Product']
