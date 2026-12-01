import type { UserRole } from "./user";

export const ACCOUNT_SEARCH_MAX_LENGTH = 254;

export type AccountSearchResult = {
  accounts: { name: string | null; email: string; role: UserRole; createdAt: string }[];
  hasNext: boolean;
};
