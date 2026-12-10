import {
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, serverTimestamp, query, where, Timestamp,
} from "firebase/firestore";
import { db } from "../firebase";
import { Campaign, CampaignDestination } from "../types";

export const PROJECT_ID = "anailda-book";
export const SITE_URL = "https://amulherempreedimentos.com.br";

const campaignsCol = () => collection(db, "projects", PROJECT_ID, "campaigns");

/** Normaliza um texto para slug de link: minúsculas, sem acento, só letras/números/hífen. */
export function toSlug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9](?:[a-z0-9-]{1,58}[a-z0-9])$/.test(slug);
}

export function buildCampaignLink(slug: string, destination: CampaignDestination = "home"): string {
  const suffix = destination === "home" ? "" : `/${destination}`;
  return `${SITE_URL}/c/${slug}${suffix}`;
}

export async function getCampaigns(): Promise<Campaign[]> {
  const snap = await getDocs(campaignsCol());
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() } as Campaign))
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
}

export async function createCampaign(data: Campaign, userId?: string) {
  if (!isValidSlug(data.slug)) throw new Error("Link inválido: use de 3 a 60 caracteres (letras minúsculas, números e hífen).");
  const ref = doc(campaignsCol(), data.slug);
  const existing = await getDoc(ref);
  if (existing.exists()) throw new Error(`Já existe uma campanha com o link "${data.slug}".`);
  const { id, ...rest } = data;
  await setDoc(ref, {
    ...rest,
    projectId: PROJECT_ID,
    spend: Number(rest.spend) || 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: userId || null,
  });
}

/** O slug não muda depois de criado (links já publicados em anúncios continuariam apontando para ele). */
export async function updateCampaign(slug: string, data: Partial<Campaign>, userId?: string) {
  const { id, slug: _slug, createdAt, projectId, ...rest } = data;
  await updateDoc(doc(campaignsCol(), slug), {
    ...rest,
    ...(rest.spend !== undefined ? { spend: Number(rest.spend) || 0 } : {}),
    updatedAt: serverTimestamp(),
    updatedBy: userId || null,
  });
}

export async function deleteCampaign(slug: string) {
  await deleteDoc(doc(campaignsCol(), slug));
}

/** Sessões e pedidos a partir de uma data (null = todo o período). */
export async function getSessionsAndOrdersSince(since: Date | null) {
  const sessionsRef = collection(db, "projects", PROJECT_ID, "sessions");
  const ordersRef = collection(db, "projects", PROJECT_ID, "orders");
  const ts = since ? Timestamp.fromDate(since) : null;
  const [sessionsSnap, ordersSnap] = await Promise.all([
    getDocs(ts ? query(sessionsRef, where("startedAt", ">=", ts)) : sessionsRef),
    getDocs(ts ? query(ordersRef, where("createdAt", ">=", ts)) : ordersRef),
  ]);
  return {
    sessions: sessionsSnap.docs.map((d) => ({ id: d.id, ...d.data() } as any)),
    orders: ordersSnap.docs.map((d) => ({ id: d.id, ...d.data() } as any)),
  };
}
