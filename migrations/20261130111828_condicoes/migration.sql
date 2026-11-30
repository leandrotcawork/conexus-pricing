CREATE TYPE "precos"."meio_avista" AS ENUM('PIX', 'A_VISTA');--> statement-breakpoint
CREATE TYPE "precos"."origem_avista" AS ENUM('API', 'DERIVADO_DA_LOJA');--> statement-breakpoint
CREATE TYPE "precos"."venda_por" AS ENUM('M2', 'EMBALAGEM', 'OUTRA');--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD COLUMN "venda_por" "precos"."venda_por";--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD COLUMN "m2_por_caixa" numeric(7,4);--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD COLUMN "preco_avista_centavos" integer;--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD COLUMN "avista_meio" "precos"."meio_avista";--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD COLUMN "avista_origem" "precos"."origem_avista";--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD COLUMN "parcelas_sem_juros" integer;--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD CONSTRAINT "observacao_condicoes_so_com_preco" CHECK ("situacao" IN ('OK', 'SEM_ESTOQUE') OR ("venda_por" IS NULL AND "preco_avista_centavos" IS NULL AND "parcelas_sem_juros" IS NULL));--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD CONSTRAINT "observacao_m2_so_por_m2" CHECK ("m2_por_caixa" IS NULL OR "venda_por" IS NOT DISTINCT FROM 'M2');--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD CONSTRAINT "observacao_m2_positivo" CHECK ("m2_por_caixa" > 0);--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD CONSTRAINT "observacao_avista_completo" CHECK (("preco_avista_centavos" IS NULL) = ("avista_meio" IS NULL) AND ("preco_avista_centavos" IS NULL) = ("avista_origem" IS NULL));--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD CONSTRAINT "observacao_avista_ate_o_preco" CHECK ("preco_avista_centavos" > 0 AND "preco_avista_centavos" <= "preco_centavos");--> statement-breakpoint
ALTER TABLE "precos"."observacao" ADD CONSTRAINT "observacao_parcelas_sem_juros" CHECK ("parcelas_sem_juros" >= 2);