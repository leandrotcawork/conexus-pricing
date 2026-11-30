import { z } from 'zod'

// Um campo de condição fora da forma deixa a condição nula; não invalida o lote nem o preço.
const Parcela = z.object({ NumberOfInstallments: z.number().int(), InterestRate: z.number() })

export const Busca = z.array(
  z.object({
    link: z.string(),
    items: z.array(
      z.object({
        ean: z.string().nullish(),
        measurementUnit: z.string().nullish().catch(null),
        unitMultiplier: z.number().nullish().catch(null),
        sellers: z.array(
          z.object({
            sellerName: z.string(),
            commertialOffer: z.object({
              Price: z.number(),
              ListPrice: z.number(),
              IsAvailable: z.boolean(),
              Installments: z.array(Parcela).optional().catch(undefined),
            }),
          }),
        ),
      }),
    ),
  }),
)
export type Busca = z.infer<typeof Busca>
export type Item = Busca[number]['items'][number]
export type OfertaComercial = Item['sellers'][number]['commertialOffer']
