-- Só a Telha Norte muda de rota: é a que mostra o desconto no Pix na busca inteligente.
UPDATE precos.fonte
SET config = config || '{"rota": "BUSCA_INTELIGENTE"}'
WHERE codigo = 'telhanorte';
