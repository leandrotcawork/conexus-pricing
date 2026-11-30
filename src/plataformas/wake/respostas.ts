import { z } from 'zod'

// Um campo de condição fora da forma deixa a condição nula; não invalida o lote nem o preço.
const Precos = z.object({
  price: z.number(),
  listPrice: z.number(),
  multiplicationFactor: z.number().nullish().catch(null),
  bestInstallment: z.object({ number: z.number().int(), fees: z.boolean() }).nullish().catch(null),
  installmentPlans: z
    .array(
      z.object({
        displayName: z.string(),
        installments: z.array(z.object({ number: z.number().int(), value: z.number() })),
      }),
    )
    .nullish()
    .catch(null),
})

// um atributo fora da forma não apaga a unidade que vem ao lado dele
const Atributo = z.object({ name: z.string(), value: z.string() }).nullable().catch(null)

const Cadastro = z.object({
  ean: z.string().nullable(),
  alias: z.string().nullable(),
  aliasComplete: z.string().nullable(),
  available: z.boolean(),
  prices: Precos.nullable(),
  attributes: z.array(Atributo).nullish().catch(null),
})
export type Cadastro = z.infer<typeof Cadastro>

export const Resposta = z.object({
  errors: z
    .array(z.object({ extensions: z.object({ code: z.string().optional() }).optional() }))
    .optional(),
  data: z
    .object({
      products: z
        .object({
          pageInfo: z.object({ hasNextPage: z.boolean() }),
          edges: z.array(z.object({ node: Cadastro })),
        })
        .nullable(),
    })
    .nullish(),
})
export type Resposta = z.infer<typeof Resposta>
