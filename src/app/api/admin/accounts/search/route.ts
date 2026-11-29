import { z } from "zod";
import { forbid, isAdmin, requireSession } from "@/lib/authz";
import { apiError, dataError, readJson } from "@/server/http-errors";
import { dbConnect } from "@/server/persistence/connection";
import { User } from "@/server/persistence/user";
import { checkMutationOrigin } from "@/server/request-origin";
import { ACCOUNT_SEARCH_MAX_LENGTH, type AccountSearchResult } from "@/shared/account-search";

const pageSize = 25;
const searchSchema = z.strictObject({
  query: z.string().max(ACCOUNT_SEARCH_MAX_LENGTH).refine(value => !value.includes("\u0000") && value.isWellFormed()).trim(),
  page: z.int().min(1).max(Math.floor(Number.MAX_SAFE_INTEGER / pageSize) + 1),
});

async function search(request: Request) {
  const originError = checkMutationOrigin(request);
  if (originError) return originError;
  const { session, error } = await requireSession();
  if (error) return error;
  if (!isAdmin(session)) return forbid();

  const parsed = searchSchema.safeParse(await readJson(request));
  if (!parsed.success) return apiError(400, "INVALID_INPUT", "Búsqueda no válida");
  const { query, page } = parsed.data;
  if (!query) return Response.json({ accounts: [], hasNext: false } satisfies AccountSearchResult);

  try {
    await dbConnect();
    const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = { $regex: literal, $options: "i" };
    const matches = await User.find({ $or: [{ name: match }, { email: match }] })
      .select({ _id: 0, name: 1, email: 1, role: 1, createdAt: 1 })
      .sort({ email: 1 })
      .skip((page - 1) * pageSize)
      .limit(pageSize + 1)
      .maxTimeMS(1000)
      .comment("whatmeal-admin-account-search")
      .lean();

    const accounts = matches.slice(0, pageSize).map(({ name, email, role, createdAt }) => ({
      name: name ?? null, email, role, createdAt: createdAt.toISOString(),
    }));
    return Response.json({ accounts, hasNext: matches.length > pageSize } satisfies AccountSearchResult);
  } catch (error) {
    return dataError(error);
  }
}

export async function POST(request: Request) {
  const response = await search(request);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
