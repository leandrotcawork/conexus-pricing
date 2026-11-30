import { z } from 'zod'

const Precos = z.object({
  price: z.number(),
  listPrice: z.number(),
  multiplicationFactor: z.number().nullish(),
  bestInstallment: z.object({ number: z.number().int(), fees: z.boolean() }).nullish(),
  installmentPlans: z
    .array(
      z.object({
        displayName: z.string(),
        installments: z.array(z.object({ number: z.number().int(), value: z.number() })),
      }),
    )
    .nullish(),
})

const Cadastro = z.object({
  ean: z.string().nullable(),
  alias: z.string().nullable(),
  aliasComplete: z.string().nullable(),
  available: z.boolean(),
  prices: Precos.nullable(),
  attributes: z.array(z.object({ name: z.string(), value: z.string() })).nullish(),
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
