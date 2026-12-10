import React, { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import { FlaskConical, Plus, X, Loader2, Copy, Check, Edit2, AlertCircle, Info, ExternalLink } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { formatCurrency } from "../lib/utils";
import { Campaign, HideableSection, LandingVariant, VariantConfig } from "../types";
import { getCampaigns, getSessionsAndOrdersSince, toSlug, PROJECT_ID } from "../services/campaignService";
import { ORIGINAL_VARIANT_ID, buildPreviewLink, createVariant, getVariants, updateVariant } from "../services/variantService";

type Period = "7" | "30" | "90" | "all";
const PERIOD_LABEL: Record<Period, string> = {
  "7": "Últimos 7 dias",
  "30": "Últimos 30 dias",
  "90": "Últimos 90 dias",
  all: "Todo o período",
};

const SECTIONS: { id: HideableSection; label: string }[] = [
  { id: "combo", label: "Combo" },
  { id: "impacto", label: "Frase de impacto" },
  { id: "jornada", label: "Jornada (linha do tempo)" },
  { id: "sobre", label: "Sobre a autora" },
  { id: "entregas", label: "O que você recebe" },
  { id: "contexto", label: "Contexto" },
];

const NO_VARIANT = "__none__";

type Metrics = { sessions: number; startedCheckout: number; generatedPix: number; orders: number; paid: number; revenue: number };
const empty = (): Metrics => ({ sessions: 0, startedCheckout: 0, generatedPix: 0, orders: 0, paid: 0, revenue: 0 });

const isPaid = (o: any) => o.paymentStatus === "paid" || o.paymentStatus === "approved";
const orderValue = (o: any) => Number(o.amounts?.total ?? o.amount ?? 0) || 0;
const orderVariant = (o: any): string | null => o.attribution?.variant || null;
const orderCampaign = (o: any): string | null => o.attribution?.lastTouch?.campaignSlug || null;

function pct(part: number, total: number) {
  return total ? `${((part / total) * 100).toFixed(1)}%` : "—";
}

/**
 * Compara a taxa de compra (pagos / sessões) com a versão original (teste z de duas proporções).
 * Só diz que há diferença com 95% de confiança; abaixo de um volume mínimo, avisa que faltam dados.
 */
function compareWithOriginal(m: Metrics, control?: Metrics): { label: string; tone: string } | null {
  if (!control) return null;
  if (m.sessions < 100 || control.sessions < 100 || m.paid + control.paid < 10) {
    return { label: "poucos dados", tone: "text-slate-400" };
  }
  const p1 = m.paid / m.sessions;
  const p0 = control.paid / control.sessions;
  const p = (m.paid + control.paid) / (m.sessions + control.sessions);
  const se = Math.sqrt(p * (1 - p) * (1 / m.sessions + 1 / control.sessions));
  if (!se) return { label: "≈ igual", tone: "text-slate-500" };
  const z = (p1 - p0) / se;
  const lift = p0 ? ((p1 - p0) / p0) * 100 : 0;
  if (z >= 1.96) return { label: `melhor (+${lift.toFixed(0)}%)`, tone: "text-emerald-600 font-semibold" };
  if (z <= -1.96) return { label: `pior (${lift.toFixed(0)}%)`, tone: "text-rose-600 font-semibold" };
  return { label: "sem diferença clara", tone: "text-slate-500" };
}

function isoToLocalInput(iso?: string) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const inputClass = "w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-bold text-slate-500 mb-1">{label}</label>
      {children}
      {hint && <p className="text-[11px] text-slate-400 mt-1">{hint}</p>}
    </div>
  );
}

export function Variants() {
  const { user, loading: authLoading } = useAuth();
  const [variants, setVariants] = useState<LandingVariant[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [period, setPeriod] = useState<Period>("30");
  const [campaignFilter, setCampaignFilter] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [editing, setEditing] = useState<LandingVariant | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [idTouched, setIdTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, authLoading, period]);

  async function loadAll() {
    setLoading(true);
    setLoadError("");
    try {
      let since: Date | null = null;
      if (period !== "all") {
        since = new Date();
        since.setDate(since.getDate() - Number(period));
        since.setHours(0, 0, 0, 0);
      }
      const [v, c, data] = await Promise.all([getVariants(), getCampaigns(), getSessionsAndOrdersSince(since)]);
      setVariants(v);
      setCampaigns(c);
      setSessions(data.sessions);
      setOrders(data.orders);
    } catch (err: any) {
      console.error("[VARIANTS] erro ao carregar", err);
      setLoadError(err?.message || "Erro ao carregar dados.");
    } finally {
      setLoading(false);
    }
  }

  const rows = useMemo(() => {
    const byId = new Map<string, Metrics>();
    const get = (id: string | null) => {
      const key = id || NO_VARIANT;
      if (!byId.has(key)) byId.set(key, empty());
      return byId.get(key)!;
    };
    for (const s of sessions) {
      if (campaignFilter && s.campaignSlug !== campaignFilter) continue;
      const m = get(s.variant || null);
      m.sessions++;
      if (s.funnel?.startedCheckout) m.startedCheckout++;
      if (s.funnel?.generatedPix) m.generatedPix++;
    }
    for (const o of orders) {
      if (campaignFilter && orderCampaign(o) !== campaignFilter) continue;
      const m = get(orderVariant(o));
      m.orders++;
      if (isPaid(o)) {
        m.paid++;
        m.revenue += orderValue(o);
      }
    }
    // Mostra todas as versões cadastradas, mesmo sem dados ainda.
    for (const v of variants) get(v.id);
    const control = byId.get(ORIGINAL_VARIANT_ID);
    const order = (id: string) => (id === ORIGINAL_VARIANT_ID ? 0 : id === NO_VARIANT ? 2 : 1);
    return Array.from(byId.entries())
      .sort((a, b) => order(a[0]) - order(b[0]) || b[1].sessions - a[1].sessions)
      .map(([id, m]) => ({
        id,
        metrics: m,
        variant: variants.find((v) => v.id === id),
        comparison: id !== ORIGINAL_VARIANT_ID && id !== NO_VARIANT ? compareWithOriginal(m, control) : null,
      }));
  }, [sessions, orders, variants, campaignFilter]);

  const handleNew = () => {
    setEditing({ id: "", projectId: PROJECT_ID, name: "", status: "active", notes: "", config: {} });
    setIsNew(true);
    setIdTouched(false);
    setFormError("");
  };

  const handleEdit = (v: LandingVariant) => {
    setEditing(JSON.parse(JSON.stringify({ ...v, createdAt: undefined, updatedAt: undefined })));
    setIsNew(false);
    setFormError("");
  };

  const setConfig = (updater: (c: VariantConfig) => VariantConfig) => {
    setEditing((prev) => (prev ? { ...prev, config: updater({ ...(prev.config || {}) }) } : prev));
  };

  const toggleSection = (id: HideableSection) => {
    setConfig((c) => {
      const set = new Set(c.hiddenSections || []);
      set.has(id) ? set.delete(id) : set.add(id);
      return { ...c, hiddenSections: Array.from(set) };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setFormError("");
    try {
      const urgency = editing.config.urgency;
      if (urgency?.enabled && !urgency.text && !urgency.endsAt) {
        throw new Error("A faixa de urgência precisa de um texto ou de uma data de término.");
      }
      if (isNew) {
        await createVariant({ ...editing, id: toSlug(editing.id) }, user?.uid);
      } else {
        await updateVariant(editing.id, editing, user?.uid);
      }
      setEditing(null);
      await loadAll();
    } catch (err: any) {
      setFormError(err?.message || "Erro ao salvar versão.");
    } finally {
      setSaving(false);
    }
  };

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const labelFor = (id: string, v?: LandingVariant) => {
    if (id === ORIGINAL_VARIANT_ID) return "Original (controle)";
    if (id === NO_VARIANT) return "Site padrão (fora de teste)";
    return v?.name || `${id} (não encontrada)`;
  };

  if (!user && !authLoading) {
    return <div className="flex items-center justify-center h-64 text-slate-500">Faça login para ver as versões do site.</div>;
  }

  const c = editing?.config || {};

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Versões do site</h1>
          <p className="text-slate-500 dark:text-slate-400">Textos e ofertas diferentes por campanha, com teste A/B.</p>
        </div>
        <button
          onClick={handleNew}
          className="flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-sm font-medium transition-colors self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Nova versão
        </button>
      </div>

      {editing && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-800 shadow-lg overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/50">
            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 uppercase tracking-tight">
              {isNew ? "Nova versão" : `Editar versão · ${editing.id}`}
            </h3>
            <button onClick={() => setEditing(null)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1">
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSave} className="p-6 space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Field label="Nome">
                <input
                  required
                  value={editing.name}
                  onChange={(e) => {
                    const name = e.target.value;
                    setEditing((p) => (p ? { ...p, name, id: isNew && !idTouched ? toSlug(name) : p.id } : p));
                  }}
                  className={inputClass}
                  placeholder="Ex: Agressiva - urgência de Natal"
                />
              </Field>
              <Field label="Identificador (não muda depois)" hint="Usado em ?v= e nas campanhas.">
                <input
                  required
                  disabled={!isNew}
                  value={editing.id}
                  onChange={(e) => {
                    setIdTouched(true);
                    const id = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "");
                    setEditing((p) => (p ? { ...p, id } : p));
                  }}
                  className={`${inputClass} disabled:opacity-60`}
                  placeholder="agressiva-natal"
                />
              </Field>
              <Field label="Status" hint="Só versões ativas aparecem no site.">
                <select
                  value={editing.status}
                  onChange={(e) => setEditing((p) => (p ? { ...p, status: e.target.value as LandingVariant["status"] } : p))}
                  className={inputClass}
                >
                  <option value="active">Ativa</option>
                  <option value="inactive">Inativa</option>
                </select>
              </Field>
            </div>

            <p className="text-xs text-slate-500 flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0" />
              Deixe um campo em branco para manter o texto atual do site. O preço não muda por versão: ele vem sempre do
              cadastro do produto (é o valor cobrado no checkout).
            </p>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              <div className="space-y-4">
                <h4 className="font-bold text-sm border-b dark:border-slate-800 pb-2">Topo da página (hero)</h4>
                <Field label="Selo acima do título" hint='Atual: "Livro de lançamento • História real • Fé, identidade e superação"'>
                  <input value={c.hero?.badge || ""} onChange={(e) => setConfig((x) => ({ ...x, hero: { ...x.hero, badge: e.target.value } }))} className={inputClass} />
                </Field>
                <div className="grid grid-cols-2 gap-4">
                  <Field label="Título (linha 1)" hint='Atual: "Livro A Mulher"'>
                    <input value={c.hero?.headline || ""} onChange={(e) => setConfig((x) => ({ ...x, hero: { ...x.hero, headline: e.target.value } }))} className={inputClass} />
                  </Field>
                  <Field label="Título em destaque (linha 2)" hint='Atual: "Anailda Cabral"'>
                    <input value={c.hero?.headlineHighlight || ""} onChange={(e) => setConfig((x) => ({ ...x, hero: { ...x.hero, headlineHighlight: e.target.value } }))} className={inputClass} />
                  </Field>
                </div>
                <Field label="Subtítulo" hint="Atual: “Uma história de superação e sucesso. Conheça a trajetória real...”">
                  <textarea rows={2} value={c.hero?.subheadline || ""} onChange={(e) => setConfig((x) => ({ ...x, hero: { ...x.hero, subheadline: e.target.value } }))} className={inputClass} />
                </Field>
                <Field label="Texto dos botões de compra" hint='Atual: "Garantir meu exemplar". Vale para todos os botões da página.'>
                  <input value={c.ctaText || ""} onChange={(e) => setConfig((x) => ({ ...x, ctaText: e.target.value }))} className={inputClass} placeholder="Ex: Quero meu livro agora" />
                </Field>
                <Field label="Rótulo acima do preço" hint='Atual: "Oferta de lançamento"'>
                  <input value={c.priceLabel || ""} onChange={(e) => setConfig((x) => ({ ...x, priceLabel: e.target.value }))} className={inputClass} placeholder="Ex: Oferta de Natal" />
                </Field>

                <h4 className="font-bold text-sm border-b dark:border-slate-800 pb-2 pt-2">Chamada final</h4>
                <Field label="Linha acima do título" hint='Atual: "Como comprar o livro A Mulher"'>
                  <input value={c.finalCta?.eyebrow || ""} onChange={(e) => setConfig((x) => ({ ...x, finalCta: { ...x.finalCta, eyebrow: e.target.value } }))} className={inputClass} />
                </Field>
                <Field label="Título" hint='Atual: "Esta história também pode despertar algo em você."'>
                  <input value={c.finalCta?.headline || ""} onChange={(e) => setConfig((x) => ({ ...x, finalCta: { ...x.finalCta, headline: e.target.value } }))} className={inputClass} />
                </Field>
                <Field label="Texto">
                  <textarea rows={2} value={c.finalCta?.text || ""} onChange={(e) => setConfig((x) => ({ ...x, finalCta: { ...x.finalCta, text: e.target.value } }))} className={inputClass} />
                </Field>
              </div>

              <div className="space-y-4">
                <h4 className="font-bold text-sm border-b dark:border-slate-800 pb-2">Urgência</h4>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={!!c.urgency?.enabled}
                    onChange={(e) => setConfig((x) => ({ ...x, urgency: { ...x.urgency, enabled: e.target.checked } }))}
                  />
                  Mostrar faixa de urgência (hero, preço e barra do celular)
                </label>
                {c.urgency?.enabled && (
                  <>
                    <Field label="Texto da faixa">
                      <input value={c.urgency?.text || ""} onChange={(e) => setConfig((x) => ({ ...x, urgency: { ...x.urgency, text: e.target.value } }))} className={inputClass} placeholder="Ex: Oferta de Natal termina em" />
                    </Field>
                    <Field
                      label="Término real da oferta (opcional)"
                      hint="Mostra um contador até esta data e esconde a faixa depois dela. Use só um prazo verdadeiro: contador que reinicia é propaganda enganosa."
                    >
                      <input
                        type="datetime-local"
                        value={isoToLocalInput(c.urgency?.endsAt)}
                        onChange={(e) =>
                          setConfig((x) => ({
                            ...x,
                            urgency: { ...x.urgency, endsAt: e.target.value ? new Date(e.target.value).toISOString() : "" },
                          }))
                        }
                        className={inputClass}
                      />
                    </Field>
                  </>
                )}

                <h4 className="font-bold text-sm border-b dark:border-slate-800 pb-2 pt-2">Seções escondidas</h4>
                <p className="text-xs text-slate-500">Página mais curta, mais direta para a compra. Hero, livro e compra final sempre aparecem.</p>
                <div className="grid grid-cols-2 gap-2">
                  {SECTIONS.map((s) => (
                    <label key={s.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={(c.hiddenSections || []).includes(s.id)} onChange={() => toggleSection(s.id)} />
                      Esconder {s.label.toLowerCase()}
                    </label>
                  ))}
                </div>

                <h4 className="font-bold text-sm border-b dark:border-slate-800 pb-2 pt-2">Carregamento</h4>
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={!!c.fastLoad} onChange={(e) => setConfig((x) => ({ ...x, fastLoad: e.target.checked }))} />
                  <span>
                    Carregamento rápido
                    <span className="block text-xs text-slate-500">Não segura a tela de abertura por 2 segundos. Recomendado para tráfego pago.</span>
                  </span>
                </label>

                <Field label="Observações internas">
                  <textarea rows={2} value={editing.notes || ""} onChange={(e) => setEditing((p) => (p ? { ...p, notes: e.target.value } : p))} className={inputClass} />
                </Field>
              </div>
            </div>

            {formError && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm flex items-start gap-2">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                {formError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-500">
                Depois de salvar e ativar, use <strong>Ver no site</strong> para conferir. Para voltar ao site normal no seu
                navegador, abra o site com <code>?v=original</code>.
              </p>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-sm rounded-lg border dark:border-slate-700">
                  Cancelar
                </button>
                <button type="submit" disabled={saving} className="flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium">
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isNew ? "Criar versão" : "Salvar"}
                </button>
              </div>
            </div>
          </form>
        </motion.div>
      )}

      <div className="flex flex-col sm:flex-row gap-3">
        <select value={period} onChange={(e) => setPeriod(e.target.value as Period)} className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-sm">
          {(Object.keys(PERIOD_LABEL) as Period[]).map((p) => (
            <option key={p} value={p}>{PERIOD_LABEL[p]}</option>
          ))}
        </select>
        <select value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)} className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-sm">
          <option value="">Todas as campanhas</option>
          {campaigns.map((camp) => (
            <option key={camp.slug} value={camp.slug}>{camp.name}</option>
          ))}
        </select>
      </div>

      {loadError && <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm">{loadError}</div>}

      {loading ? (
        <div className="flex items-center justify-center h-48">
          <Loader2 className="w-6 h-6 animate-spin text-rose-600" />
        </div>
      ) : (
        <>
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <th className="px-3 py-3 text-left font-bold">Versão</th>
                  <th className="px-3 py-3 text-right font-bold">Sessões</th>
                  <th className="px-3 py-3 text-right font-bold">Checkout</th>
                  <th className="px-3 py-3 text-right font-bold">Pix gerado</th>
                  <th className="px-3 py-3 text-right font-bold">Pedidos</th>
                  <th className="px-3 py-3 text-right font-bold">Pagos</th>
                  <th className="px-3 py-3 text-right font-bold" title="Pagos ÷ sessões">Taxa de compra</th>
                  <th className="px-3 py-3 text-right font-bold">Receita</th>
                  <th className="px-3 py-3 text-right font-bold" title="Receita ÷ sessões">Receita/sessão</th>
                  <th className="px-3 py-3 text-right font-bold" title="Comparação com a original, 95% de confiança">vs. original</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-6 py-12 text-center text-slate-500">
                      <FlaskConical className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                      Nenhuma versão ainda. Crie uma e escolha a divisão na campanha.
                    </td>
                  </tr>
                )}
                {rows.map(({ id, metrics: m, variant, comparison }) => (
                  <tr key={id} className={`border-b border-slate-100 dark:border-slate-800 ${variant?.status === "inactive" ? "opacity-60" : ""}`}>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold">{labelFor(id, variant)}</span>
                        {variant && (
                          <span className={`text-[10px] px-2 py-0.5 rounded-full ${variant.status === "active" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300" : "bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400"}`}>
                            {variant.status === "active" ? "ativa" : "inativa"}
                          </span>
                        )}
                      </div>
                      {id !== NO_VARIANT && (
                        <div className="flex items-center gap-1 text-xs text-slate-500">
                          <span>?v={id}</span>
                          <button onClick={() => copy(buildPreviewLink(id), id)} className="p-1 hover:text-slate-700" title="Copiar link da versão">
                            {copied === id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                          </button>
                          <a href={buildPreviewLink(id)} target="_blank" rel="noreferrer" className="p-1 hover:text-slate-700" title="Ver no site">
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          {variant && (
                            <button onClick={() => handleEdit(variant)} className="p-1 hover:text-slate-700" title="Editar">
                              <Edit2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{m.sessions}</td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {m.startedCheckout}
                      <span className="block text-[10px] text-slate-400">{pct(m.startedCheckout, m.sessions)}</span>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{m.generatedPix}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{m.orders}</td>
                    <td className="px-3 py-3 text-right tabular-nums font-semibold">{m.paid}</td>
                    <td className="px-3 py-3 text-right tabular-nums font-semibold">{pct(m.paid, m.sessions)}</td>
                    <td className="px-3 py-3 text-right tabular-nums font-semibold">{formatCurrency(m.revenue)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{m.sessions ? formatCurrency(m.revenue / m.sessions) : "—"}</td>
                    <td className={`px-3 py-3 text-right text-xs ${comparison?.tone || ""}`}>{comparison?.label || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Para um teste justo, coloque "Original" e a nova versão no mesmo link de campanha (ex: 50/50): o mesmo público,
            no mesmo período, vê as duas. "vs. original" só aponta vencedora com 95% de confiança e pelo menos 100 sessões
            por versão; antes disso, espere mais dados. "Site padrão (fora de teste)" são visitas que não passaram por
            nenhuma versão.
          </p>
        </>
      )}
    </div>
  );
}
