import React, { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import {
  Megaphone, Plus, X, Loader2, Copy, Check, Edit2, ChevronDown, ChevronRight, AlertCircle, Info, Trash2,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { formatCurrency } from "../lib/utils";
import { Campaign, CampaignDestination, CampaignPlatform, LandingVariant } from "../types";
import { getVariants, ORIGINAL_VARIANT_ID } from "../services/variantService";
import {
  PROJECT_ID, buildCampaignLink, createCampaign, getCampaigns, getSessionsAndOrdersSince, isValidSlug, toSlug, updateCampaign,
} from "../services/campaignService";

type Period = "7" | "30" | "90" | "all";

const PERIOD_LABEL: Record<Period, string> = {
  "7": "Últimos 7 dias",
  "30": "Últimos 30 dias",
  "90": "Últimos 90 dias",
  all: "Todo o período",
};

const PLATFORM_LABEL: Record<CampaignPlatform, string> = {
  meta: "Meta (Facebook/Instagram)",
  google: "Google Ads",
  tiktok: "TikTok",
  youtube: "YouTube",
  whatsapp: "WhatsApp",
  email: "E-mail",
  outro: "Outro",
};

const DESTINATION_LABEL: Record<CampaignDestination, string> = {
  home: "Página inicial",
  produtos: "Página de produtos",
  checkout: "Direto no checkout",
};

/** Parâmetros de URL sugeridos por plataforma, para separar os resultados por anúncio. */
const URL_PARAMS_HINT: Partial<Record<CampaignPlatform, string>> = {
  meta: "utm_source=meta&utm_medium=paid&utm_content={{ad.name}}&utm_term={{adset.name}}",
  google: "utm_source=google&utm_medium=cpc&utm_content={creative}&utm_term={keyword}",
  tiktok: "utm_source=tiktok&utm_medium=paid&utm_content=__CID_NAME__",
};

type Metrics = {
  linkOpens: number;
  sessions: number;
  startedCheckout: number;
  generatedPix: number;
  orders: number;
  paid: number;
  revenue: number;
};

const emptyMetrics = (): Metrics => ({
  linkOpens: 0, sessions: 0, startedCheckout: 0, generatedPix: 0, orders: 0, paid: 0, revenue: 0,
});

type Row = {
  key: string;
  label: string;
  campaign?: Campaign;
  metrics: Metrics;
  byAd: Map<string, Metrics>;
};

function isPaidOrder(o: any) {
  return o.paymentStatus === "paid" || o.paymentStatus === "approved";
}

function orderValue(o: any) {
  return Number(o.amounts?.total ?? o.amount ?? 0) || 0;
}

function hostOf(url?: string | null): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host.includes("amulherempreedimentos") ? null : host;
  } catch {
    return null;
  }
}

/** Agrupamento para o que não veio de um link de campanha cadastrado. */
function otherOriginKey(t: any): string {
  if (!t) return "Direto / orgânico";
  if (t.utmSource) return `${t.utmSource}${t.utmCampaign ? ` · ${t.utmCampaign}` : ""}`;
  if (t.fbclid) return "Meta (clique sem UTM)";
  if (t.gclid) return "Google Ads (clique sem UTM)";
  const host = hostOf(t.referrer);
  if (host) {
    if (/facebook|instagram/.test(host)) return `${host} (orgânico)`;
    if (/google\./.test(host)) return "Google (orgânico)";
    return host;
  }
  return "Direto / orgânico";
}

function pct(part: number, total: number) {
  if (!total) return "—";
  return `${((part / total) * 100).toFixed(1)}%`;
}

export function Campaigns() {
  const { user, loading: authLoading } = useAuth();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [variantOptions, setVariantOptions] = useState<LandingVariant[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [period, setPeriod] = useState<Period>("30");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [editing, setEditing] = useState<Campaign | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [showOthers, setShowOthers] = useState(true);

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
      const [camps, data, variants] = await Promise.all([
        getCampaigns(),
        getSessionsAndOrdersSince(since),
        getVariants().catch(() => [] as LandingVariant[]),
      ]);
      setCampaigns(camps);
      setVariantOptions(variants);
      setSessions(data.sessions);
      setOrders(data.orders);
    } catch (err: any) {
      console.error("[CAMPAIGNS] erro ao carregar", err);
      setLoadError(err?.message || "Erro ao carregar dados.");
    } finally {
      setLoading(false);
    }
  }

  const { campaignRows, otherRows, totals } = useMemo(() => {
    const bySlug = new Map<string, Row>();
    const others = new Map<string, Row>();
    const totals = emptyMetrics();

    for (const c of campaigns) {
      bySlug.set(c.slug, { key: c.slug, label: c.name, campaign: c, metrics: emptyMetrics(), byAd: new Map() });
    }

    const rowFor = (slug: string | null | undefined, touch: any): Row => {
      if (slug) {
        if (!bySlug.has(slug)) {
          bySlug.set(slug, { key: slug, label: `${slug} (não cadastrada)`, metrics: emptyMetrics(), byAd: new Map() });
        }
        return bySlug.get(slug)!;
      }
      const key = otherOriginKey(touch);
      if (!others.has(key)) others.set(key, { key, label: key, metrics: emptyMetrics(), byAd: new Map() });
      return others.get(key)!;
    };

    const adMetrics = (row: Row, adName: string | null | undefined) => {
      const key = adName || "(sem identificação do anúncio)";
      if (!row.byAd.has(key)) row.byAd.set(key, emptyMetrics());
      return row.byAd.get(key)!;
    };

    const addSession = (m: Metrics, s: any) => {
      m.sessions++;
      if (s.funnel?.openedCampaignLink) m.linkOpens++;
      if (s.funnel?.startedCheckout) m.startedCheckout++;
      if (s.funnel?.generatedPix) m.generatedPix++;
    };
    const addOrder = (m: Metrics, o: any) => {
      m.orders++;
      if (isPaidOrder(o)) {
        m.paid++;
        m.revenue += orderValue(o);
      }
    };

    for (const s of sessions) {
      const row = rowFor(s.campaignSlug, s);
      addSession(row.metrics, s);
      addSession(totals, s);
      if (s.campaignSlug) addSession(adMetrics(row, s.utmContent), s);
    }

    for (const o of orders) {
      const touch = o.attribution?.lastTouch || null;
      const row = rowFor(touch?.campaignSlug, touch);
      addOrder(row.metrics, o);
      addOrder(totals, o);
      if (touch?.campaignSlug) addOrder(adMetrics(row, touch.utmContent), o);
    }

    const byActivity = (a: Row, b: Row) => b.metrics.revenue - a.metrics.revenue || b.metrics.sessions - a.metrics.sessions;
    const campaignRows = Array.from(bySlug.values()).sort((a, b) => {
      const aArchived = a.campaign?.status === "archived" ? 1 : 0;
      const bArchived = b.campaign?.status === "archived" ? 1 : 0;
      return aArchived - bArchived || byActivity(a, b);
    });
    const otherRows = Array.from(others.values()).sort(byActivity);
    return { campaignRows, otherRows, totals };
  }, [campaigns, sessions, orders]);

  const handleNew = () => {
    setEditing({
      projectId: PROJECT_ID,
      slug: "",
      name: "",
      platform: "meta",
      destination: "home",
      status: "active",
      spend: 0,
      notes: "",
      variants: [],
    });
    setIsNew(true);
    setSlugTouched(false);
    setFormError("");
  };

  const handleEdit = (c: Campaign) => {
    setEditing({ ...c, variants: (c.variants || []).map((v) => ({ ...v })) });
    setIsNew(false);
    setFormError("");
  };

  const handleChange = (field: keyof Campaign, value: any) => {
    setEditing((prev) => {
      if (!prev) return prev;
      const next = { ...prev, [field]: value };
      if (field === "name" && isNew && !slugTouched) next.slug = toSlug(value);
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    setFormError("");
    try {
      if (isNew) {
        const slug = toSlug(editing.slug);
        if (!isValidSlug(slug)) throw new Error("Link inválido: use de 3 a 60 caracteres (letras minúsculas, números e hífen).");
        await createCampaign({ ...editing, slug }, user?.uid);
      } else {
        await updateCampaign(editing.slug, editing, user?.uid);
      }
      setEditing(null);
      await loadAll();
    } catch (err: any) {
      setFormError(err?.message || "Erro ao salvar campanha.");
    } finally {
      setSaving(false);
    }
  };

  const updateSplit = (index: number, field: "id" | "weight", value: string) => {
    setEditing((prev) => {
      if (!prev) return prev;
      const variants = [...(prev.variants || [])];
      variants[index] = { ...variants[index], [field]: field === "weight" ? Number(value) : value };
      return { ...prev, variants };
    });
  };
  const addSplit = () => {
    setEditing((prev) => {
      if (!prev) return prev;
      const variants = [...(prev.variants || [])];
      const used = new Set(variants.map((v) => v.id));
      const next = [ORIGINAL_VARIANT_ID, ...variantOptions.map((v) => v.id)].find((id) => !used.has(id)) || ORIGINAL_VARIANT_ID;
      variants.push({ id: next, weight: 50 });
      return { ...prev, variants };
    });
  };
  const removeSplit = (index: number) => {
    setEditing((prev) => (prev ? { ...prev, variants: (prev.variants || []).filter((_, i) => i !== index) } : prev));
  };
  const splitTotal = (editing?.variants || []).reduce((acc, v) => acc + (Number(v.weight) || 0), 0);

  const copy = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* ignore */
    }
  };

  const toggleExpanded = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  };

  const showCost = period === "all";

  const renderMetricCells = (m: Metrics, spend?: number) => {
    const cpa = showCost && spend && m.paid ? spend / m.paid : null;
    const roas = showCost && spend ? m.revenue / spend : null;
    return (
      <>
        <td className="px-3 py-3 text-right tabular-nums">{m.linkOpens || "—"}</td>
        <td className="px-3 py-3 text-right tabular-nums">{m.sessions}</td>
        <td className="px-3 py-3 text-right tabular-nums">
          {m.startedCheckout}
          <span className="block text-[10px] text-slate-400">{pct(m.startedCheckout, m.sessions)}</span>
        </td>
        <td className="px-3 py-3 text-right tabular-nums">{m.generatedPix}</td>
        <td className="px-3 py-3 text-right tabular-nums">{m.orders}</td>
        <td className="px-3 py-3 text-right tabular-nums font-semibold">
          {m.paid}
          <span className="block text-[10px] font-normal text-slate-400">{pct(m.paid, m.sessions)}</span>
        </td>
        <td className="px-3 py-3 text-right tabular-nums font-semibold">{formatCurrency(m.revenue)}</td>
        <td className="px-3 py-3 text-right tabular-nums text-slate-500">{spend ? formatCurrency(spend) : "—"}</td>
        <td className="px-3 py-3 text-right tabular-nums">{cpa !== null ? formatCurrency(cpa) : "—"}</td>
        <td className={`px-3 py-3 text-right tabular-nums font-semibold ${roas !== null ? (roas >= 1 ? "text-emerald-600" : "text-rose-600") : ""}`}>
          {roas !== null ? `${roas.toFixed(2)}x` : "—"}
        </td>
      </>
    );
  };

  const statusBadge = (c?: Campaign) => {
    if (!c) return <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">não cadastrada</span>;
    const map = {
      active: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300",
      paused: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
      archived: "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-500",
    } as const;
    const label = { active: "ativa", paused: "pausada", archived: "arquivada" }[c.status];
    return <span className={`text-[10px] px-2 py-0.5 rounded-full ${map[c.status]}`}>{label}</span>;
  };

  const headerCells = (
    <tr className="text-[10px] uppercase tracking-wider text-slate-500 border-b border-slate-200 dark:border-slate-800">
      <th className="px-3 py-3 text-left font-bold">Campanha / origem</th>
      <th className="px-3 py-3 text-right font-bold" title="Sessões que abriram o site pelo link /c/... da campanha">Acessos link</th>
      <th className="px-3 py-3 text-right font-bold" title="Todas as sessões atribuídas (inclui quem voltou depois)">Sessões</th>
      <th className="px-3 py-3 text-right font-bold">Checkout</th>
      <th className="px-3 py-3 text-right font-bold">Pix gerado</th>
      <th className="px-3 py-3 text-right font-bold">Pedidos</th>
      <th className="px-3 py-3 text-right font-bold">Pagos</th>
      <th className="px-3 py-3 text-right font-bold">Receita</th>
      <th className="px-3 py-3 text-right font-bold">Investido</th>
      <th className="px-3 py-3 text-right font-bold">CPA</th>
      <th className="px-3 py-3 text-right font-bold">ROAS</th>
    </tr>
  );

  if (!user && !authLoading) {
    return <div className="flex items-center justify-center h-64 text-slate-500">Faça login para ver as campanhas.</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">Campanhas</h1>
          <p className="text-slate-500 dark:text-slate-400">Links rastreáveis para anúncios e o resultado real de cada um.</p>
        </div>
        <div className="flex gap-3">
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
            className="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg text-sm"
          >
            {(Object.keys(PERIOD_LABEL) as Period[]).map((p) => (
              <option key={p} value={p}>{PERIOD_LABEL[p]}</option>
            ))}
          </select>
          <button
            onClick={handleNew}
            className="flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-sm font-medium transition-colors"
          >
            <Plus className="w-4 h-4" />
            Nova campanha
          </button>
        </div>
      </div>

      {editing && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          className="bg-white dark:bg-slate-900 rounded-2xl border border-rose-200 dark:border-rose-800 shadow-lg overflow-hidden"
        >
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-800/50">
            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 uppercase tracking-tight">
              {isNew ? "Nova campanha" : `Editar campanha · ${editing.slug}`}
            </h3>
            <button onClick={() => setEditing(null)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 p-1">
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSave} className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Nome da campanha</label>
                <input
                  required
                  value={editing.name}
                  onChange={(e) => handleChange("name", e.target.value)}
                  className="w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                  placeholder="Ex: Natal - versão agressiva"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Link (não pode ser alterado depois)</label>
                <div className="flex items-center text-sm border rounded-lg dark:border-slate-700 overflow-hidden">
                  <span className="px-3 py-2 bg-slate-50 dark:bg-slate-800 text-slate-500 border-r dark:border-slate-700 whitespace-nowrap">/c/</span>
                  <input
                    required
                    disabled={!isNew}
                    value={editing.slug}
                    onChange={(e) => {
                      setSlugTouched(true);
                      handleChange("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
                    }}
                    className="flex-1 px-3 py-2 dark:bg-slate-800 outline-none disabled:opacity-60"
                    placeholder="natal-agressivo"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Plataforma</label>
                  <select
                    value={editing.platform}
                    onChange={(e) => handleChange("platform", e.target.value)}
                    className="w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                  >
                    {(Object.keys(PLATFORM_LABEL) as CampaignPlatform[]).map((p) => (
                      <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Destino</label>
                  <select
                    value={editing.destination}
                    onChange={(e) => handleChange("destination", e.target.value)}
                    className="w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                  >
                    {(Object.keys(DESTINATION_LABEL) as CampaignDestination[]).map((d) => (
                      <option key={d} value={d}>{DESTINATION_LABEL[d]}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Status</label>
                  <select
                    value={editing.status}
                    onChange={(e) => handleChange("status", e.target.value)}
                    className="w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                  >
                    <option value="active">Ativa</option>
                    <option value="paused">Pausada</option>
                    <option value="archived">Arquivada</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-500 mb-1">Valor investido total (R$)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={editing.spend ?? 0}
                    onChange={(e) => handleChange("spend", e.target.value)}
                    className="w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700 tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Observações</label>
                <textarea
                  value={editing.notes || ""}
                  onChange={(e) => handleChange("notes", e.target.value)}
                  rows={2}
                  className="w-full px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                  placeholder="Ex: público frio, criativo em vídeo, oferta de frete grátis"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-500 mb-1">Versões do site (teste A/B)</label>
                <p className="text-xs text-slate-500 mb-2">
                  Sem versões, o link abre o site padrão. Com mais de uma, cada visitante recebe uma delas pelo peso
                  (ex: original 50 e agressiva 50) e sempre vê a mesma.
                </p>
                <div className="space-y-2">
                  {(editing.variants || []).map((split, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <select
                        value={split.id}
                        onChange={(e) => updateSplit(i, "id", e.target.value)}
                        className="flex-1 px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700"
                      >
                        <option value={ORIGINAL_VARIANT_ID}>Original (site sem alterações)</option>
                        {variantOptions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}{v.status !== "active" ? " (inativa)" : ""}
                          </option>
                        ))}
                        {split.id !== ORIGINAL_VARIANT_ID && !variantOptions.some((v) => v.id === split.id) && (
                          <option value={split.id}>{split.id} (não encontrada)</option>
                        )}
                      </select>
                      <input
                        type="number"
                        min="0"
                        value={split.weight}
                        onChange={(e) => updateSplit(i, "weight", e.target.value)}
                        className="w-20 px-3 py-2 text-sm border rounded-lg dark:bg-slate-800 dark:border-slate-700 tabular-nums"
                        title="Peso"
                      />
                      <span className="w-12 text-xs text-slate-500 tabular-nums text-right">
                        {splitTotal ? `${Math.round(((Number(split.weight) || 0) / splitTotal) * 100)}%` : "—"}
                      </span>
                      <button type="button" onClick={() => removeSplit(i)} className="p-2 text-slate-400 hover:text-rose-600" title="Remover">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <button type="button" onClick={addSplit} className="flex items-center gap-1 text-xs font-semibold text-rose-600 hover:text-rose-700">
                    <Plus className="w-3 h-3" /> Adicionar versão
                  </button>
                  {(editing.variants || []).some((v) => v.id !== ORIGINAL_VARIANT_ID && variantOptions.find((o) => o.id === v.id)?.status !== "active") && (
                    <p className="text-xs text-amber-700 dark:text-amber-400">
                      Versões inativas ou não encontradas abrem o site padrão.
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 space-y-3 text-sm">
                <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Link para colocar no anúncio</p>
                {editing.slug ? (
                  <div className="flex items-center gap-2">
                    <code className="flex-1 break-all text-rose-700 dark:text-rose-300">{buildCampaignLink(toSlug(editing.slug), editing.destination)}</code>
                    <button
                      type="button"
                      onClick={() => copy(buildCampaignLink(toSlug(editing.slug), editing.destination), "form-link")}
                      className="p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700"
                      title="Copiar link"
                    >
                      {copied === "form-link" ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                ) : (
                  <p className="text-slate-400">Preencha o nome para gerar o link.</p>
                )}
                {URL_PARAMS_HINT[editing.platform] && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-700 space-y-2">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Parâmetros de URL (opcional, recomendado)</p>
                    <p className="text-xs text-slate-500">
                      Cole no campo "Parâmetros de URL" do anúncio. A plataforma preenche o nome de cada anúncio
                      sozinha, e o painel mostra o resultado separado por anúncio.
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 break-all text-xs">{URL_PARAMS_HINT[editing.platform]}</code>
                      <button
                        type="button"
                        onClick={() => copy(URL_PARAMS_HINT[editing.platform]!, "form-params")}
                        className="p-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700"
                        title="Copiar parâmetros"
                      >
                        {copied === "form-params" ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  {formError}
                </div>
              )}

              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setEditing(null)} className="px-4 py-2 text-sm rounded-lg border dark:border-slate-700">
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex items-center gap-2 px-4 py-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white rounded-lg text-sm font-medium"
                >
                  {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isNew ? "Criar campanha" : "Salvar"}
                </button>
              </div>
            </div>
          </form>
        </motion.div>
      )}

      {!showCost && (
        <div className="flex items-start gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-500">
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          CPA e ROAS aparecem só em "Todo o período", porque o valor investido informado é o total da campanha.
        </div>
      )}

      {loadError && (
        <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 text-sm">{loadError}</div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-48">
          <Loader2 className="w-6 h-6 animate-spin text-rose-600" />
        </div>
      ) : (
        <>
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <table className="w-full text-sm min-w-[980px]">
              <thead>{headerCells}</thead>
              <tbody>
                {campaignRows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-6 py-12 text-center text-slate-500">
                      <Megaphone className="w-10 h-10 mx-auto mb-3 text-slate-300" />
                      Nenhuma campanha ainda. Crie uma e use o link gerado nos seus anúncios.
                    </td>
                  </tr>
                )}
                {campaignRows.map((row) => {
                  const isOpen = expanded.has(row.key);
                  const link = row.campaign ? buildCampaignLink(row.campaign.slug, row.campaign.destination) : null;
                  return (
                    <React.Fragment key={row.key}>
                      <tr className={`border-b border-slate-100 dark:border-slate-800 ${row.campaign?.status === "archived" ? "opacity-60" : ""}`}>
                        <td className="px-3 py-3">
                          <div className="flex items-start gap-2">
                            <button
                              onClick={() => toggleExpanded(row.key)}
                              className="mt-0.5 text-slate-400 hover:text-slate-600 disabled:opacity-30"
                              disabled={row.byAd.size === 0}
                              title="Ver por anúncio"
                            >
                              {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                            </button>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold">{row.label}</span>
                                {statusBadge(row.campaign)}
                              </div>
                              <div className="flex items-center gap-1 text-xs text-slate-500">
                                <span>/c/{row.key}</span>
                                {row.campaign && <span>· {PLATFORM_LABEL[row.campaign.platform]}</span>}
                                {link && (
                                  <button onClick={() => copy(link, row.key)} className="p-1 hover:text-slate-700" title="Copiar link">
                                    {copied === row.key ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                  </button>
                                )}
                                {row.campaign && (
                                  <button onClick={() => handleEdit(row.campaign!)} className="p-1 hover:text-slate-700" title="Editar">
                                    <Edit2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        {renderMetricCells(row.metrics, row.campaign?.spend)}
                      </tr>
                      {isOpen &&
                        Array.from(row.byAd.entries())
                          .sort((a, b) => b[1].revenue - a[1].revenue || b[1].sessions - a[1].sessions)
                          .map(([ad, m]) => (
                            <tr key={`${row.key}-${ad}`} className="bg-slate-50/60 dark:bg-slate-800/30 border-b border-slate-100 dark:border-slate-800 text-xs">
                              <td className="px-3 py-2 pl-10 text-slate-600 dark:text-slate-300">↳ {ad}</td>
                              {renderMetricCells(m)}
                            </tr>
                          ))}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <button
              onClick={() => setShowOthers((v) => !v)}
              className="w-full flex items-center gap-2 px-4 py-3 text-sm font-semibold text-left"
            >
              {showOthers ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              Outras origens (sem link de campanha)
            </button>
            {showOthers && (
              <table className="w-full text-sm min-w-[980px]">
                <thead>{headerCells}</thead>
                <tbody>
                  {otherRows.length === 0 && (
                    <tr>
                      <td colSpan={11} className="px-6 py-6 text-center text-slate-500">Sem dados no período.</td>
                    </tr>
                  )}
                  {otherRows.map((row) => (
                    <tr key={row.key} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="px-3 py-3 font-medium">{row.label}</td>
                      {renderMetricCells(row.metrics)}
                    </tr>
                  ))}
                  <tr className="bg-slate-50 dark:bg-slate-800/50 font-semibold">
                    <td className="px-3 py-3">Total geral (todas as origens)</td>
                    {renderMetricCells(totals)}
                  </tr>
                </tbody>
              </table>
            )}
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            Sessões e pedidos são atribuídos ao último clique de anúncio dos últimos 30 dias. "Acessos link" conta só quem
            abriu o site pelo link da campanha. O funil (checkout, Pix) só existe para sessões registradas depois da
            atualização do rastreamento; pedidos antigos aparecem em "Direto / orgânico".
          </p>
        </>
      )}
    </div>
  );
}
