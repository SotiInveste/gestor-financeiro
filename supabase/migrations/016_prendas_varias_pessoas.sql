-- ═══════════════════════════════════════════════════════════
-- 016 — Várias pessoas a dar e a receber a mesma prenda
--
-- Uma prenda tinha uma pessoa de cada lado (giver_id e
-- recipient_id). Passa a ter uma lista de cada lado: uma prenda dos
-- avós é dos dois, e uma prenda para a casa é para o casal.
--
-- Listas na própria prenda, e não uma tabela de ligação: gravar é um
-- pedido só, e a prenda nunca fica com metade das pessoas por um
-- deles ter falhado. O que se perde é a chave estrangeira — aceitável
-- porque a app nunca apaga pessoas, só as arquiva.
--
-- As colunas antigas FICAM. A app escreve nelas a primeira pessoa da
-- lista, para se poder voltar à versão anterior sem perder nada.
--
-- As políticas RLS do fin_gifts (migração 010) cobrem a tabela
-- inteira, colunas novas incluídas.
--
-- Aditiva e idempotente. Correr no SQL Editor.
-- ═══════════════════════════════════════════════════════════

alter table public.fin_gifts
  add column if not exists giver_ids     uuid[] not null default '{}',
  add column if not exists recipient_ids uuid[] not null default '{}';

-- As prendas que já têm pessoa passam-na para a lista. Só onde a
-- lista está vazia: correr outra vez não desfaz escolhas.
update public.fin_gifts
   set giver_ids = array[giver_id]
 where giver_id is not null and giver_ids = '{}';

update public.fin_gifts
   set recipient_ids = array[recipient_id]
 where recipient_id is not null and recipient_ids = '{}';

-- Para a API dar pelas colunas novas já, e não daqui a pouco.
notify pgrst, 'reload schema';


-- ═══════════════════════════════════════════════════════════
-- Veredicto — em linhas, que os RAISE NOTICE perdem-se no
-- SQL Editor do Supabase.
-- ═══════════════════════════════════════════════════════════

select
  (select count(*) from public.fin_gifts)                              as prendas,
  (select count(*) from public.fin_gifts where giver_ids <> '{}')      as com_quem_deu,
  (select count(*) from public.fin_gifts where recipient_ids <> '{}')  as com_quem_recebeu,
  case
    when exists (select 1 from public.fin_gifts
                  where (giver_id is not null and not giver_id = any(giver_ids))
                     or (recipient_id is not null and not recipient_id = any(recipient_ids)))
      then 'FALHOU — ha pessoas que nao passaram para as listas'
    else 'OK — as prendas ja podem ter varias pessoas'
  end                                                                  as veredicto;
