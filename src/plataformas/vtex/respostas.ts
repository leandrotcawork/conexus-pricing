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

const ParcelaDaBusca = Parcela.extend({
  PaymentSystemName: z.string().nullish().catch(null),
  Value: z.number().nullish().catch(null),
})

/** A busca inteligente: o total vem no corpo, e a disponibilidade é a quantidade. */
export const Pagina = z.object({
  recordsFiltered: z.number().int(),
  products: z.array(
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
                AvailableQuantity: z.number(),
                spotPrice: z.number().nullish().catch(null),
                Installments: z.array(ParcelaDaBusca).optional().catch(undefined),
              }),
            }),
          ),
        }),
      ),
    }),
  ),
})
export type Pagina = z.infer<typeof Pagina>
export type ItemDaBusca = Pagina['products'][number]['items'][number]
export type OfertaDaBusca = ItemDaBusca['sellers'][number]['commertialOffer']
