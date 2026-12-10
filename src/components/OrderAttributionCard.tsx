import React from "react";
import { motion } from "motion/react";
import { Megaphone } from "lucide-react";
import { formatDate } from "../lib/utils";
import { AttributionTouch, OrderAttribution } from "../types";

function toDate(value: any): Date | null {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

/** Resumo legível da origem: "Meta Ads (fbclid)", "google / cpc", "Direto / orgânico"... */
export function describeTouch(touch?: AttributionTouch | null): string {
  if (!touch) return "Direto / orgânico";
  if (touch.utmSource) {
    return [touch.utmSource, touch.utmMedium].filter(Boolean).join(" / ");
  }
  if (touch.fbclid) return "Meta (clique sem UTM)";
  if (touch.gclid) return "Google Ads (clique sem UTM)";
  if (touch.ttclid) return "TikTok (clique sem UTM)";
  if (touch.referrer) {
    try {
      return new URL(touch.referrer).hostname.replace(/^www\./, "");
    } catch {
      return touch.referrer;
    }
  }
  return "Direto / orgânico";
}

function Row({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div className="flex justify-between gap-3">
      <span className="text-slate-500 shrink-0">{label}</span>
      <span className="font-medium text-right break-all">{value}</span>
    </div>
  );
}

function TouchBlock({ title, touch }: { title: string; touch?: AttributionTouch | null }) {
  const at = toDate(touch?.at);
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{title}</p>
      <p className="font-semibold">{describeTouch(touch)}</p>
      {touch && (
        <div className="space-y-1 text-xs">
          <Row label="Campanha" value={touch.utmCampaign} />
          <Row label="Anúncio (content)" value={touch.utmContent} />
          <Row label="Termo" value={touch.utmTerm} />
          <Row label="Link de campanha" value={touch.campaignSlug} />
          <Row label="Versão do site" value={touch.variant} />
          <Row label="Página de entrada" value={touch.landingPage} />
          <Row label="Clique Meta" value={touch.fbclid ? "sim (fbclid)" : null} />
          <Row label="Clique Google" value={touch.gclid ? "sim (gclid)" : null} />
          <Row label="Data do clique" value={at ? formatDate(at) : null} />
        </div>
      )}
    </div>
  );
}

export function OrderAttributionCard({ attribution }: { attribution?: OrderAttribution | null }) {
  const first = attribution?.firstTouch;
  const last = attribution?.lastTouch;
  const sameTouch = !!first && !!last && toDate(first.at)?.getTime() === toDate(last.at)?.getTime();

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.17 }}
      className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-6"
    >
      <h3 className="text-lg font-semibold mb-4 flex items-center gap-2">
        <Megaphone className="w-5 h-5 text-slate-400" />
        Origem da venda
      </h3>

      {!attribution ? (
        <p className="text-sm text-slate-500">
          Sem dados de origem. Pedidos feitos antes da atualização do rastreamento não têm essa informação.
        </p>
      ) : (
        <div className="space-y-4 text-sm">
          <TouchBlock title={sameTouch || !first ? "Origem" : "Último clique (antes da compra)"} touch={last || first} />
          {first && !sameTouch && <TouchBlock title="Primeiro contato" touch={first} />}
        </div>
      )}
    </motion.div>
  );
}
