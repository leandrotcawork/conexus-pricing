import { z } from 'zod'

const Parcela = z.object({ NumberOfInstallments: z.number().int(), InterestRate: z.number() })

export const Busca = z.array(
  z.object({
    link: z.string(),
    items: z.array(
      z.object({
        ean: z.string().nullish(),
        measurementUnit: z.string().nullish(),
        unitMultiplier: z.number().nullish(),
        sellers: z.array(
          z.object({
            sellerName: z.string(),
            commertialOffer: z.object({
              Price: z.number(),
              ListPrice: z.number(),
              IsAvailable: z.boolean(),
              Installments: z.array(Parcela).optional(),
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
