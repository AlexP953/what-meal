export const EXPECTED_ACCOUNT_HEADER = "X-Expected-Account";
export const ACCOUNT_DELETED_MESSAGE = "Usuario eliminado";

export type UserRole = "admin" | "user";

export interface PublicUser {
  _id: string;
  id: string;
  email: string;
  name?: string;
  role: UserRole;
  createdAt: string;
  updatedAt: string;
}
