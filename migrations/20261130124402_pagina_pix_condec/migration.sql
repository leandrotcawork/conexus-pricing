-- A página de onde a Condec declara o desconto no Pix; sem ela a coleta segue sem Pix.
UPDATE precos.fonte
SET config = config || '{"paginaPix": "https://www.condec.com.br/bacia-convencional-p47-axis-branco-deca"}'
WHERE codigo = 'condec';
