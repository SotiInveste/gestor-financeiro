// ═══════════════════════════════════════════════════════════
// Camada de acesso a dados (Supabase)
// ═══════════════════════════════════════════════════════════

import { sb } from "./auth.js";
import { chunk } from "./utils.js";

let currentUserId = null;

export function setUserId(id) { currentUserId = id; }
export function getUserId() { return currentUserId; }

// ─── Movimentos ───

/** Linhas por pedido. O Supabase corta por omissão às 1000. */
const PAGINA = 1000;

/**
 * Carrega todos os movimentos não arquivados do utilizador.
 *
 * Em páginas: o Supabase devolve no máximo 1000 linhas por pedido e
 * não avisa que cortou. Como vêm dos mais recentes para os mais
 * antigos, eram os anos antigos que desapareciam.
 *
 * O id desempata a ordem — sem ele, movimentos do mesmo dia podiam
 * repetir-se ou faltar na passagem de uma página para a outra.
 *
 * Avança pelo que chegou, e só pára numa página vazia: se o limite do
 * projecto for menor do que PAGINA, uma página curta não é a última.
 */
export async function fetchTransactions() {
  const todos = [];
  for (;;) {
    const { data, error } = await sb
      .from("fin_transactions")
      .select("*")
      .is("deleted_at", null)
      .order("value_date", { ascending: false })
      .order("id")
      .range(todos.length, todos.length + PAGINA - 1);
    if (error) throw error;
    if (!data?.length) return todos;
    todos.push(...data);
  }
}

/** Insere vários movimentos de uma vez (importação). */
export async function insertTransactions(rows) {
  const withUser = rows.map(r => ({ ...r, user_id: currentUserId }));
  const inserted = [];

  // Blocos de 200 para não exceder limites do payload
  for (const block of chunk(withUser, 200)) {
    const { data, error } = await sb
      .from("fin_transactions")
      .insert(block)
      .select();
    if (error) throw error;
    inserted.push(...(data || []));
  }
  return inserted;
}

/**
 * Grava movimentos vindos do banco, ignorando os que já existem.
 *
 * A deduplicação é feita pela base de dados, no índice único
 * (bank_account_id, entry_reference), e não por um filtro do lado
 * do cliente: o estado local não vê movimentos apagados, mas o
 * índice continua a contá-los. Ver a migração 007.
 *
 * Devolve apenas as linhas efetivamente inseridas.
 */
export async function upsertBankTransactions(rows) {
  const withUser = rows.map(r => ({ ...r, user_id: currentUserId }));
  const inserted = [];

  for (const block of chunk(withUser, 200)) {
    const { data, error } = await sb
      .from("fin_transactions")
      .upsert(block, {
        onConflict: "bank_account_id,entry_reference",
        ignoreDuplicates: true,
      })
      .select();
    if (error) throw error;
    inserted.push(...(data || []));
  }
  return inserted;
}

export async function insertTransaction(row) {
  const { data, error } = await sb
    .from("fin_transactions")
    .insert({ ...row, user_id: currentUserId })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Atualiza campos de um movimento. */
export async function updateTransaction(id, patch) {
  const { data, error } = await sb
    .from("fin_transactions")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Marca vários movimentos como validados. */
export async function validateMany(ids) {
  if (!ids.length) return;
  const { error } = await sb
    .from("fin_transactions")
    .update({ is_validated: true })
    .in("id", ids);
  if (error) throw error;
}

/**
 * Põe vários movimentos na mesma categoria, de uma vez.
 *
 * Para quando se cria uma regra: os movimentos por categorizar que ela
 * apanha são arrumados num só pedido, em vez de um por movimento.
 */
export async function categorizeMany(ids, categoryId) {
  if (!ids.length) return;
  const { error } = await sb
    .from("fin_transactions")
    .update({ category_id: categoryId, is_confirmed: true })
    .in("id", ids);
  if (error) throw error;
}

/**
 * Escreve a mesma nota em vários movimentos.
 *
 * Quem chama passa só os que estão sem nota: a nota de uma regra
 * nunca substitui o que se escreveu à mão.
 */
export async function setNotes(ids, note) {
  if (!ids.length) return;
  const { error } = await sb
    .from("fin_transactions")
    .update({ note })
    .in("id", ids);
  if (error) throw error;
}

/** Soft delete — preserva o histórico. */
export async function archiveTransaction(id) {
  const { error } = await sb
    .from("fin_transactions")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/**
 * Movimentos arquivados.
 *
 * Consulta à parte, e só quando pedida: são o histórico morto, e
 * carregá-los no arranque com os outros seria pagar por dados que
 * quase nunca se olham.
 */
export async function fetchArchivedTransactions() {
  const { data, error } = await sb
    .from("fin_transactions")
    .select("*")
    .not("deleted_at", "is", null)
    .order("value_date", { ascending: false });
  if (error) throw error;
  return data || [];
}

/** Desfaz o arquivo — o movimento volta a contar para os totais. */
export async function restoreTransaction(id) {
  const { error } = await sb
    .from("fin_transactions")
    .update({ deleted_at: null })
    .eq("id", id);
  if (error) throw error;
}

// ─── Regras de categorização ───

export async function fetchRules() {
  const { data, error } = await sb
    .from("fin_rules")
    .select("*")
    .order("keyword");
  if (error) throw error;
  return data || [];
}

/**
 * Cria ou atualiza uma regra (a keyword é única por utilizador).
 *
 * A keyword é normalizada aqui para maiúsculas; o índice único é
 * sobre as colunas simples (user_id, keyword), não sobre upper() —
 * ver a migração 002.
 */
export async function upsertRule(keyword, categoryId, { note } = {}) {
  const clean = keyword.trim().toUpperCase();
  const linha = { user_id: currentUserId, keyword: clean, category_id: categoryId };
  // A nota só vai no pedido quando foi mexida. Ausente, o upsert deixa
  // a da regra como estava — e as regras sem nota continuam a gravar
  // mesmo antes de correr a migração 015.
  if (note !== undefined) linha.note = note ? note.trim() : null;
  const { data, error } = await sb
    .from("fin_rules")
    .upsert(linha, { onConflict: "user_id,keyword" })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/**
 * Altera uma regra pelo id — palavra, categoria ou nota.
 *
 * Não pelo upsert da palavra: mudar a palavra com o upsert criava uma
 * regra nova e deixava a antiga para trás.
 */
export async function updateRule(id, patch) {
  const linha = { ...patch };
  if (linha.keyword) linha.keyword = linha.keyword.trim().toUpperCase();
  const { data, error } = await sb
    .from("fin_rules")
    .update(linha)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteRule(id) {
  const { error } = await sb.from("fin_rules").delete().eq("id", id);
  if (error) throw error;
}

// ─── Categorias ───

/** Grupos e categorias, carregados juntos no arranque. */
export async function fetchCategoryGroups() {
  const { data, error } = await sb
    .from("fin_category_groups")
    .select("*")
    .order("sort_order");
  if (error) throw error;
  return data || [];
}

export async function fetchCategories() {
  const { data, error } = await sb
    .from("fin_categories")
    .select("*")
    .order("sort_order");
  if (error) throw error;
  return data || [];
}

/** Cria uma categoria. O código é atribuído como max(code) + 1. */
export async function insertCategory({ groupId, name, kind = "expense" }) {
  const { data: maxes, error: errMax } = await sb
    .from("fin_categories")
    .select("code, sort_order, group_id")
    .order("code", { ascending: false });
  if (errMax) throw errMax;

  const nextCode = (Number(maxes?.[0]?.code) || 99) + 1;
  const noGrupo = (maxes || []).filter(c => c.group_id === groupId);
  const nextOrder = Math.max(0, ...noGrupo.map(c => Number(c.sort_order) || 0)) + 1;

  const { data, error } = await sb
    .from("fin_categories")
    .insert({
      user_id: currentUserId,
      group_id: groupId,
      name: name.trim(),
      kind,
      code: nextCode,
      sort_order: nextOrder,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateCategory(id, patch) {
  const { data, error } = await sb
    .from("fin_categories")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/**
 * Apagar só é permitido se nada apontar para a categoria.
 * Devolve as contagens para a interface poder oferecer arquivar.
 */
export async function categoryUsage(id) {
  const [mov, reg] = await Promise.all([
    sb.from("fin_transactions").select("id", { count: "exact", head: true })
      .eq("category_id", id).is("deleted_at", null),
    sb.from("fin_rules").select("id", { count: "exact", head: true })
      .eq("category_id", id),
  ]);
  if (mov.error) throw mov.error;
  if (reg.error) throw reg.error;
  return { movimentos: mov.count || 0, regras: reg.count || 0 };
}

export async function deleteCategory(id) {
  const { error } = await sb.from("fin_categories").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Persiste a ordem de várias categorias.
 *
 * Updates individuais em vez de um upsert: o upsert do PostgREST
 * envia a linha inteira e falharia nas colunas obrigatórias que
 * aqui não são enviadas.
 */
export async function updateCategoryOrder(items) {
  await Promise.all(items.map(({ id, sort_order }) =>
    sb.from("fin_categories").update({ sort_order }).eq("id", id)
      .then(({ error }) => { if (error) throw error; })
  ));
}

/** Quantas categorias tem um grupo (inclui arquivadas). */
export async function groupUsage(id) {
  const { count, error } = await sb
    .from("fin_categories")
    .select("id", { count: "exact", head: true })
    .eq("group_id", id);
  if (error) throw error;
  return count || 0;
}

/** Cria um grupo. O código é atribuído como max(code) + 1. */
export async function insertGroup({ name, emoji = "" }) {
  const { data: existentes, error: errMax } = await sb
    .from("fin_category_groups")
    .select("code, sort_order")
    .order("code", { ascending: false });
  if (errMax) throw errMax;

  const nextCode = (Number(existentes?.[0]?.code) || 10) + 1;
  const nextOrder = Math.max(0, ...(existentes || []).map(g => Number(g.sort_order) || 0)) + 1;

  const { data, error } = await sb
    .from("fin_category_groups")
    .insert({
      user_id: currentUserId,
      name: name.trim(),
      emoji: emoji.trim(),
      code: nextCode,
      sort_order: nextOrder,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateGroup(id, patch) {
  const { data, error } = await sb
    .from("fin_category_groups")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Persiste a ordem dos grupos. Mesmo motivo do updateCategoryOrder. */
export async function updateGroupOrder(items) {
  await Promise.all(items.map(({ id, sort_order }) =>
    sb.from("fin_category_groups").update({ sort_order }).eq("id", id)
      .then(({ error }) => { if (error) throw error; })
  ));
}

export async function deleteGroup(id) {
  const { error } = await sb.from("fin_category_groups").delete().eq("id", id);
  if (error) throw error;
}

// ─── Prendas (migração 010) ───

export async function fetchGiftRecipients() {
  const { data, error } = await sb
    .from("fin_gift_recipients")
    .select("*")
    .order("name");
  if (error) throw error;
  return data || [];
}

export async function insertGiftRecipient(name) {
  const { data, error } = await sb
    .from("fin_gift_recipients")
    .insert({ user_id: currentUserId, name: name.trim() })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateGiftRecipient(id, patch) {
  const { data, error } = await sb
    .from("fin_gift_recipients")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/**
 * Todas as prendas do utilizador.
 *
 * Sem filtro por ano: a tabela é pequena — uma linha por prenda, não
 * por movimento — e filtrar aqui obrigaria a ir ao servidor sempre
 * que se mudasse de ano no seletor.
 */
export async function fetchGifts() {
  const { data, error } = await sb
    .from("fin_gifts")
    .select("*")
    .order("created_at");
  if (error) throw error;
  return data || [];
}

/**
 * Grava uma prenda, com ou sem a migração 016 corrida.
 *
 * As listas de pessoas (giver_ids, recipient_ids) são dela. Sem elas
 * na base de dados grava-se o resto, que inclui a primeira pessoa nas
 * colunas antigas — só fica por gravar uma segunda pessoa, e aí o
 * erro tem de chegar a quem está a escolher.
 */
async function gravarGift(campos, pedido) {
  let { data, error } = await pedido(campos);
  if (error && /giver_ids|recipient_ids/.test(error.message || "")) {
    const { giver_ids = [], recipient_ids = [], ...resto } = campos;
    if (giver_ids.length > 1 || recipient_ids.length > 1) {
      throw new Error("Para ter várias pessoas falta correr a migração 016 no Supabase.");
    }
    ({ data, error } = await pedido(resto));
  }
  if (error) throw error;
  return data;
}

export async function insertGift(row) {
  return gravarGift({ ...row, user_id: currentUserId }, campos =>
    sb.from("fin_gifts").insert(campos).select().single());
}

export async function updateGift(id, patch) {
  return gravarGift(patch, campos =>
    sb.from("fin_gifts").update(campos).eq("id", id).select().single());
}

/** Apagar mesmo: uma prenda não é histórico financeiro, o movimento é. */
export async function deleteGift(id) {
  const { error } = await sb.from("fin_gifts").delete().eq("id", id);
  if (error) throw error;
}

/**
 * Miniaturas das prendas (migração 011).
 *
 * Tabela à parte para o fetchGifts não arrastar as imagens atrás.
 * Cada linha é um data URI já reduzido no browser.
 */
export async function fetchGiftImages() {
  const { data, error } = await sb
    .from("fin_gift_images")
    .select("gift_id, data");
  if (error) throw error;
  return data || [];
}

/** Upsert e não insert: o gift_id é a chave primária, uma imagem por prenda. */
export async function upsertGiftImage(giftId, data) {
  const { error } = await sb
    .from("fin_gift_images")
    .upsert({ gift_id: giftId, user_id: currentUserId, data }, { onConflict: "gift_id" });
  if (error) throw error;
}

export async function deleteGiftImage(giftId) {
  const { error } = await sb.from("fin_gift_images").delete().eq("gift_id", giftId);
  if (error) throw error;
}

// ─── Períodos pagos, por grupo (migração 013) ───
//
// O mês é 1..12 nesta tabela, não o 0..11 do JavaScript. A conversão
// é feita no resumo-grupo.js, num único sítio.

export async function fetchGroupPaid(groupCode) {
  const { data, error } = await sb
    .from("fin_group_paid")
    .select("year, month")
    .eq("group_code", groupCode);
  if (error) throw error;
  return data || [];
}

/** A presença da linha é que significa "pago" — ver a migração 013. */
export async function setGroupPaid(groupCode, year, month) {
  const { error } = await sb
    .from("fin_group_paid")
    .upsert(
      { user_id: currentUserId, group_code: groupCode, year, month },
      { onConflict: "user_id,group_code,year,month", ignoreDuplicates: true },
    );
  if (error) throw error;
}

export async function unsetGroupPaid(groupCode, year, month) {
  const { error } = await sb
    .from("fin_group_paid")
    .delete()
    .eq("group_code", groupCode)
    .eq("year", year)
    .eq("month", month);
  if (error) throw error;
}

// ─── Contas bancárias ligadas (open banking) ───

/** Cria uma conta manual — sem open banking por trás. */
export async function insertManualAccount(name) {
  const { data, error } = await sb
    .from("fin_bank_accounts")
    .insert({
      user_id: currentUserId,
      kind: "manual",
      display_name: name.trim(),
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateAccount(id, patch) {
  const { data, error } = await sb
    .from("fin_bank_accounts")
    .update(patch)
    .eq("id", id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Soft delete, como em todo o resto da app. */
export async function archiveAccount(id) {
  const { error } = await sb
    .from("fin_bank_accounts")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw error;
}

/** Carrega as contas ligadas que não foram desligadas. */
export async function fetchBankAccounts() {
  const { data, error } = await sb
    .from("fin_bank_accounts")
    .select("*")
    .is("deleted_at", null)
    .order("created_at");
  if (error) throw error;
  return data || [];
}
