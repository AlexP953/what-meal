import { z } from "zod";
import { addMealSchema } from "../src/lib/validations";

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
export const snapshotSchema = z.object({
  version: z.literal(2).optional(),
  email: z.string().min(1),
  password: z.string().min(1),
  meal: z.looseObject({
    ...addMealSchema.shape,
    name: z.string().min(1),
    _id: objectId,
    id: objectId,
    userId: objectId,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  }),
  deletedId: objectId.optional(),
}).refine(({ version, meal, deletedId }) =>
  (version === undefined || deletedId !== undefined) && meal.id !== deletedId,
);
