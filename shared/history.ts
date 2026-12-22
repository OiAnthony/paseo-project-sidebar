import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const historyRpc = defineRpc({
  name: "history.list",
  input: z.object({}),
  output: z.array(z.object({
    hostId: z.string().min(1),
    id: z.string(),
    title: z.string(),
    project: z.string().nullable(),
    branch: z.string().nullable().optional(),
    archivedAt: z.string(),
  })),
});
