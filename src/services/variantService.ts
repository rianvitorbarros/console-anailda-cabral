import { collection, doc, getDoc, getDocs, setDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firebase";
import { LandingVariant } from "../types";
import { PROJECT_ID, SITE_URL, isValidSlug } from "./campaignService";

/** Versão de controle: o site sem alterações. Não tem documento. */
export const ORIGINAL_VARIANT_ID = "original";

const variantsCol = () => collection(db, "projects", PROJECT_ID, "landingVariants");

export function buildPreviewLink(id: string) {
  return `${SITE_URL}/?v=${id}`;
}

export async function getVariants(): Promise<LandingVariant[]> {
  const snap = await getDocs(variantsCol());
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data() } as LandingVariant))
    .sort((a, b) => (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0));
}

/** Remove strings vazias e campos indefinidos, para o site usar o texto padrão. */
function cleanConfig(value: any): any {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") {
    const out: any = {};
    for (const [k, v] of Object.entries(value)) {
      const cleaned = cleanConfig(v);
      if (cleaned === undefined || cleaned === "") continue;
      if (cleaned && typeof cleaned === "object" && !Array.isArray(cleaned) && Object.keys(cleaned).length === 0) continue;
      out[k] = cleaned;
    }
    return out;
  }
  return typeof value === "string" ? value.trim() : value;
}

export async function createVariant(data: LandingVariant, userId?: string) {
  if (data.id === ORIGINAL_VARIANT_ID) throw new Error('"original" é reservado para o site sem alterações.');
  if (!isValidSlug(data.id)) throw new Error("Identificador inválido: use de 3 a 60 caracteres (letras minúsculas, números e hífen).");
  const ref = doc(variantsCol(), data.id);
  if ((await getDoc(ref)).exists()) throw new Error(`Já existe uma versão com o identificador "${data.id}".`);
  const { id, ...rest } = data;
  await setDoc(ref, {
    ...rest,
    projectId: PROJECT_ID,
    config: cleanConfig(rest.config || {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: userId || null,
  });
}

export async function updateVariant(id: string, data: Partial<LandingVariant>, userId?: string) {
  const { id: _id, createdAt, projectId, ...rest } = data;
  await updateDoc(doc(variantsCol(), id), {
    ...rest,
    ...(rest.config ? { config: cleanConfig(rest.config) } : {}),
    updatedAt: serverTimestamp(),
    updatedBy: userId || null,
  });
}
